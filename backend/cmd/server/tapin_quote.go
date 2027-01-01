package main

// Central and supplier-direct quotes and order-time repricing use the exact inventory
// origin. Only a definitive Tipax activation refusal or parcel size limit
// can select Tapin Post. Neither branch permits a local tariff fallback.
import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/pricing"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/shippingquote"
	"github.com/drup/platform/internal/tapin"
)

// tapinAPIBaseURL is the single upstream host override point; tests
// point it at an httptest server.
var tapinAPIBaseURL = tapin.DefaultBaseURL

func newTapinClient() *tapin.Client {
	return tapin.NewClient(tapinAPIBaseURL)
}

// tapinQuoteError is a user-facing quote failure: its message is
// shown to the customer verbatim (an upstream Tapin message, or one
// of the explicit Persian explanations below).
type tapinQuoteError struct{ Message string }

func (e *tapinQuoteError) Error() string { return e.Message }

const (
	tapinMsgUnreachable    = "برقراری ارتباط با تاپین ممکن نشد. دوباره تلاش کنید."
	tapinMsgOriginUnmapped = "مختصات تاپین انبار تأمین‌کننده ثبت نشده است؛ هزینه ارسال این سفارش از تاپین قابل استعلام نیست."
	tapinMsgDestUnmapped   = "استان/شهر مقصد در داده‌های جغرافیایی تاپین یافت نشد؛ هزینه ارسال قابل استعلام نیست."
)

// tapinProviderMessage translates only the provider's documented status
// codes. Provider response text is deliberately never sent to a browser:
// upstream text is outside our trust boundary and can be inconsistent or
// include information that must not be reflected back to a customer.
// Keep the numeric code in the API response where it is useful for support.
func tapinProviderMessage(status int) string {
	switch status {
	case tapin.StatusTokenNotFound:
		return "توکن تاپین این فروشگاه معتبر نیست؛ توکن را دوباره ذخیره کنید."
	case tapin.StatusForbidden:
		return "تاپین مجوز این عملیات را برای فروشگاه تأیید نکرد."
	case tapin.StatusNoShopSelected:
		return "شناسهٔ فروشگاه تاپین معتبر نیست یا فروشگاه فعالی انتخاب نشده است."
	case tapin.StatusServiceNotActivated:
		return "سرویس تیپاکس برای این فروشگاه در تاپین فعال نیست."
	default:
		return "تاپین این درخواست را تأیید نکرد؛ تنظیمات اتصال را بررسی و دوباره تلاش کنید."
	}
}

// tapinQuoteErrorBody renders the quote failure in the quote
// endpoints' {"error": ...} shape, flagged so clients can tell a
// Tapin verdict from a local validation error.
func tapinQuoteErrorBody(err error) string {
	msg := tapinMsgUnreachable
	var qe *tapinQuoteError
	if errors.As(err, &qe) {
		msg = qe.Message
	}
	data := map[string]any{"error": msg, "tapinError": true}
	if msg == tapinMsgDestUnmapped {
		data["code"] = "shipping_destination_unmapped"
	}
	body, _ := json.Marshal(data)
	return string(body)
}

// --- fare cache -----------------------------------------------------

type tapinFareCacheEntry struct {
	fareToman int64
	expires   time.Time
}

var tapinFareCache = struct {
	sync.Mutex
	entries map[string]tapinFareCacheEntry
}{entries: map[string]tapinFareCacheEntry{}}

const tapinFareCacheTTL = 2 * time.Minute

func tapinCredentialCacheKey(creds repository.SupplierTapinCredentials) string {
	return fmt.Sprintf("%q|%q|%q|%x", creds.WarehouseID, creds.SupplierID, creds.ShopID, sha256.Sum256([]byte(creds.Token)))
}

func tapinFareCacheGet(key string) (int64, bool) {
	tapinFareCache.Lock()
	defer tapinFareCache.Unlock()
	e, ok := tapinFareCache.entries[key]
	if !ok || time.Now().After(e.expires) {
		return 0, false
	}
	return e.fareToman, true
}

func tapinFareCachePut(key string, fareToman int64) {
	tapinFareCache.Lock()
	defer tapinFareCache.Unlock()
	tapinFareCache.entries[key] = tapinFareCacheEntry{fareToman: fareToman, expires: time.Now().Add(tapinFareCacheTTL)}
}

// tapinLineWeightGrams is the goods weight fed to the inquiry: the
// recorded weight, or the platform's 500g fallback for an unweighed
// item (the same fallback the formula quote documents).
func tapinLineWeightGrams(line shippingQuoteLine) int {
	if line.WeightG > 0 {
		return line.WeightG
	}
	return 500
}

// Round fractional centimetres up so a parcel cannot select a too-small box.
func tapinDimensionCM(millimeters int) int {
	if millimeters <= 0 {
		return 0
	}
	return (millimeters-1)/10 + 1
}

// rialToToman converts Rials to Tomans rounded half-up — the same
// conversion shippingquote.LegFareToman applies to formula fares.
func rialToToman(rial int64) int64 {
	if rial < 0 {
		return 0
	}
	fare := rial / 10
	if rial%10 >= 5 {
		fare++
	}
	return fare
}

func checkedTapinGoods(lines []shippingQuoteLine) ([]tapin.TipaxProduct, int64, int64, error) {
	products := make([]tapin.TipaxProduct, 0, len(lines))
	var weight, value int64
	for _, line := range lines {
		if err := validateOrderItemQuantity(line.Quantity); err != nil || line.WeightG < 0 {
			return nil, 0, 0, pricing.ErrInvalidMoney
		}
		w := tapinLineWeightGrams(line)
		partWeight, err := pricing.CheckedMultiply(int64(w), int64(line.Quantity))
		if err != nil {
			return nil, 0, 0, err
		}
		weight, err = pricing.CheckedAdd(weight, partWeight)
		if err != nil || weight > pricing.MaxTransportMoney {
			return nil, 0, 0, pricing.ErrInvalidMoney
		}
		// Tapin's existing adapter contract uses integer rials. Convert once here.
		amount, err := pricing.CheckedMultiply(line.UnitPriceToman, 10)
		if err != nil {
			return nil, 0, 0, err
		}
		partValue, err := pricing.CheckedMultiply(amount, int64(line.Quantity))
		if err != nil {
			return nil, 0, 0, err
		}
		value, err = pricing.CheckedAdd(value, partValue)
		if err != nil {
			return nil, 0, 0, err
		}
		products = append(products, tapin.TipaxProduct{AmountPerCount: amount, DiscountPerCount: 0, WeightPerCount: w, Count: line.Quantity})
	}
	return products, weight, value, nil
}

func tapinRepositoryFor(db *sql.DB, supplierRepo *repository.SupplierRepository) *repository.TapinRepository {
	if db == nil {
		return nil
	}
	repo := repository.NewTapinRepository(db)
	if supplierRepo != nil {
		repo.WithTokenCipher(supplierRepo.TapinCipher())
	}
	return repo
}

func priceTapinQuoteLegs(ctx context.Context, tapinRepo *repository.TapinRepository, quote *shippingQuote, lines []shippingQuoteLine, dest shippingQuoteDestination) error {
	if quote != nil && quote.PricingError != nil {
		return quote.PricingError
	}
	if tapinRepo == nil || quote == nil {
		return &tapinQuoteError{Message: tapinMsgUnreachable}
	}
	// Group lines by leg origin key, exactly as computeShippingQuote
	// grouped them into quote.Legs.
	linesByLeg := map[string][]shippingQuoteLine{}
	for _, line := range lines {
		if line.Quantity <= 0 {
			continue
		}
		key, _ := legOrigin(line)
		linesByLeg[key] = append(linesByLeg[key], line)
	}
	repo := tapinRepo
	client := newTapinClient()
	changed := false
	for i := range quote.Legs {
		leg := &quote.Legs[i]
		legLines := linesByLeg[leg.OriginID]
		if len(legLines) == 0 {
			return &tapinQuoteError{Message: tapinMsgOriginUnmapped}
		}
		source := legLines[0]
		var creds repository.SupplierTapinCredentials
		var origin repository.SupplierOriginWarehouse
		var err error
		direct := source.Fulfillment == "supplier_direct"
		for _, line := range legLines {
			if (line.Fulfillment == "supplier_direct") != direct || line.WarehouseID != source.WarehouseID ||
				line.SupplierWarehouseID != source.SupplierWarehouseID || (direct && line.SupplierID != source.SupplierID) {
				return &tapinQuoteError{Message: tapinMsgOriginUnmapped}
			}
		}
		if direct {
			creds, origin, err = repo.WarehouseTapin(ctx, source.SupplierID, source.SupplierWarehouseID, true)
		} else {
			if source.WarehouseID == "" {
				return &tapinQuoteError{Message: tapinMsgOriginUnmapped}
			}
			// Same precedence as the platform settings: a managed pair is
			// authoritative. Never mix a partial override with a stored token.
			creds, origin, err = repo.CentralPickup(ctx, source.WarehouseID, strings.TrimSpace(os.Getenv("TAPIN_PLATFORM_SHOP_ID")), strings.TrimSpace(os.Getenv("TAPIN_PLATFORM_TOKEN")))
		}
		if err != nil {
			return &tapinQuoteError{Message: tapinMsgUnreachable}
		}
		if !creds.Connected() {
			return &tapinQuoteError{Message: "اتصال تاپین انبار مبدأ این کالا کامل نیست. با فروشگاه تماس بگیرید."}
		}
		fare, err := tapinLegFare(ctx, repo, client, creds, origin, legLines, dest)
		if err != nil {
			return err
		}
		leg.Fare = fare
		leg.Source = "tapin"
		leg.Estimated = false
		changed = true
	}
	if !changed {
		return nil
	}
	var total int64
	for _, leg := range quote.Legs {
		if err := pricing.AccumulateMoney(&total, leg.Fare, 1); err != nil {
			return err
		}
	}
	quote.TotalShipping = total
	quote.QuoteID = shippingQuoteIDFor(quote.Legs, quote.Allocations, total, quoteDestinationKey(dest))
	return nil
}

// tapinLegFare prices a single pickup using its own shop and token.
// Any failure is a *tapinQuoteError carrying the message to surface.
func tapinLegFare(ctx context.Context, repo *repository.TapinRepository, client *tapin.Client, creds repository.SupplierTapinCredentials, origin repository.SupplierOriginWarehouse, legLines []shippingQuoteLine, dest shippingQuoteDestination) (int64, error) {
	if origin.TapinCityID <= 0 || origin.TapinProvinceID <= 0 {
		return 0, &tapinQuoteError{Message: tapinMsgOriginUnmapped}
	}
	destProvinceID, destCityID, ok, err := repo.ResolveDestinationGeo(ctx, dest.Province, dest.City)
	if err != nil {
		return 0, &tapinQuoteError{Message: tapinMsgUnreachable}
	}
	if !ok {
		return 0, &tapinQuoteError{Message: tapinMsgDestUnmapped}
	}
	serviceType := 2 // inter-city (guide p.8)
	if origin.TapinCityID == destCityID {
		serviceType = 7 // intra-city
	}
	products, goodsWeight, goodsValueRial, goodsErr := checkedTapinGoods(legLines)
	if goodsErr != nil {
		return 0, goodsErr
	}

	// Guide rule (pp.3, 20): a Tipax parcel's total weight is at
	// least 1kg — lighter parcels are entered as 1kg. The padding is
	// carried in package_weight so the goods lines stay truthful.
	packageWeight := 0
	if goodsWeight < 1000 {
		packageWeight = int(1000 - goodsWeight)
	}
	boxes, err := repo.ListActiveBoxes(ctx)
	if err != nil {
		return 0, &tapinQuoteError{Message: tapinMsgUnreachable}
	}
	box, err := warehouseBox(legLines, boxes, 6000)
	post := func() (int64, error) {
		return postWarehouseFare(ctx, client, creds, dest, destProvinceID, destCityID, legLines, products, goodsWeight)
	}
	if err == errNoFit {
		return post()
	}
	if err != nil {
		return 0, err
	}
	length, width, height := box.LengthCm, box.WidthCm, box.HeightCm
	productJSON, _ := json.Marshal(products)
	cacheKey := fmt.Sprintf("%s|%d|%d|%d|%d|%d|%d|%d|%d|%d|%d|%x", tapinCredentialCacheKey(creds), origin.TapinCityID, destProvinceID, destCityID, goodsWeight, goodsValueRial, serviceType, packageWeight, length, width, height, sha256.Sum256(productJSON))
	if fare, hit := tapinFareCacheGet(cacheKey); hit {
		return fare, nil
	}
	res, err := client.TipaxCheckPrice(ctx, creds.Token, tapin.TipaxCheckPriceRequest{
		ShopID:             creds.ShopID,
		ReceiverProvinceID: destProvinceID,
		ReceiverCityID:     destCityID,
		ProductTypeID:      1,  // general/package (guide p.8)
		PackingTypeID:      2,  // «نیاز به بسته بندی ندارد» — seller packs (guide p.2)
		PaymentType:        10, // online/prepaid (guide p.7)
		ServiceType:        serviceType,
		DeliveryType:       10, // deliver at customer address (guide p.7)
		PickupType:         20, // drop at branch — the guide's rule under 10 orders (p.3)
		Products:           products,
		Length:             length,
		Width:              width,
		Height:             height,
		PackageWeight:      packageWeight,
	})
	if err != nil {
		if errors.Is(err, dependencybudget.ErrOverloaded) {
			return 0, err
		}
		if tapin.IsServiceNotActivated(err) {
			return post()
		}
		var ue *tapin.UpstreamError
		if errors.As(err, &ue) {
			return 0, &tapinQuoteError{Message: tapinProviderMessage(ue.Status)}
		}
		return 0, &tapinQuoteError{Message: tapinMsgUnreachable}
	}
	fare, err := shippingquote.CheckedLegFareToman(0, shippingquote.Rates{BaseRateRial: res.TotalSendPrice})
	if err != nil || fare <= 0 || fare > pricing.MaxTransportMoney {
		return 0, pricing.ErrInvalidMoney
	}
	tapinFareCachePut(cacheKey, fare)
	return fare, nil
}

// Tapin Post rejects parcels below 50 g (1517). Preserve actual unit
// weights and apply the minimum once to the parcel, just like Tipax.
// Use the same package_weight on inquiry and registration.
func postPackageWeight(goodsGrams int64) int {
	if goodsGrams > 0 && goodsGrams < 50 {
		return 50 - int(goodsGrams)
	}
	return 0
}

func postWarehouseFare(ctx context.Context, client *tapin.Client, creds repository.SupplierTapinCredentials, dest shippingQuoteDestination, province, city int, lines []shippingQuoteLine, products []tapin.TipaxProduct, weight int64) (int64, error) {
	if weight <= 0 || weight > 30000 {
		return 0, errNoFit
	}
	catalog, err := client.PostPackingBoxes(ctx, creds.Token, creds.ShopID)
	if err != nil {
		return 0, postQuoteFailure(err)
	}
	box, err := warehouseBox(lines, postBoxes(catalog), 30000)
	if err != nil {
		return 0, err
	}
	id, err := strconv.Atoi(box.ID)
	if err != nil || id <= 0 {
		return 0, errNoFit
	}
	first, last := splitReceiverName(dest.FullName)
	req := tapin.PostQuoteRequest{Packaging: postPackageWeight(weight), ShopID: creds.ShopID, Province: province, City: city, BoxID: id, FirstName: first, LastName: last, Mobile: normalizePersianDigits(dest.Mobile), Address: dest.Address, PostalCode: normalizePersianDigits(dest.PostalCode), Employee: -1, Payment: 1, OrderType: 1, PacketType: 2, Insurance: true}
	for _, prod := range products {
		req.Products = append(req.Products, tapin.PostProduct{Count: prod.Count, Price: prod.AmountPerCount, Weight: prod.WeightPerCount, Title: "کالا"})
	}
	rial, err := client.PostCheckPrice(ctx, creds.Token, req)
	if err != nil {
		return 0, postQuoteFailure(err)
	}
	fare, err := shippingquote.CheckedLegFareToman(0, shippingquote.Rates{BaseRateRial: rial})
	if err != nil || fare <= 0 || fare > pricing.MaxTransportMoney {
		return 0, pricing.ErrInvalidMoney
	}
	return fare, nil
}

func postQuoteFailure(err error) error {
	if errors.Is(err, dependencybudget.ErrOverloaded) {
		return err
	}
	return &tapinQuoteError{Message: "استعلام هزینهٔ پست از تاپین انجام نشد. نشانی را بررسی کنید و دوباره تلاش کنید."}
}
