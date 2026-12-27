package main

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

	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/pricing"
	"github.com/drup/platform/internal/repository"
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
	body, _ := json.Marshal(map[string]interface{}{"error": msg, "tapinError": true})
	return string(body)
}

func tapinCredentialCacheKey(creds repository.SupplierTapinCredentials) string {
	return fmt.Sprintf("%q|%q|%x", creds.SupplierID, creds.ShopID, sha256.Sum256([]byte(creds.Token)))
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

// Both checkout paths quote the same resolved origins. The old formula
// remains available to historical returns only, never as a customer fare.
func priceTapinQuoteLegs(ctx context.Context, repo *repository.TapinRepository, q *shippingQuote, lines []shippingQuoteLine, d shippingQuoteDestination) error {
	if repo == nil || q == nil || len(q.Legs) == 0 {
		return shippingFailure()
	}
	if q.PricingError != nil {
		return q.PricingError
	}
	byOrigin := map[string][]shippingQuoteLine{}
	for _, line := range lines {
		k, _ := legOrigin(line)
		byOrigin[k] = append(byOrigin[k], line)
	}
	var total int64
	var plans []domain.ShippingPlan
	for i := range q.Legs {
		leg := &q.Legs[i]
		group := byOrigin[leg.OriginID]
		if len(group) == 0 {
			return shippingFailure()
		}
		shipments, err := quoteOrigin(ctx, repo, group, d)
		if err != nil {
			return err
		}
		if len(shipments) == 0 || len(plans)+len(shipments) > 12 {
			return errNoFit
		}
		leg.Fare = 0
		leg.WeightGrams = 0
		leg.Source = "tapin"
		leg.Estimated = false
		leg.Parcels = nil
		for _, s := range shipments {
			p := s.Parcel
			if p.Fare <= 0 {
				return shippingFailure()
			}
			if err = pricing.AccumulateMoney(&leg.Fare, p.Fare, 1); err != nil {
				return err
			}
			leg.WeightGrams += int64(p.Weight + p.Packaging)
			leg.Parcels = append(leg.Parcels, p)
		}
		leg.PlanDigest = quoteFingerprint(shipments)
		leg.BoxLabel = fmt.Sprintf("%d بسته", len(shipments))
		plans = append(plans, shipments...)
		if err = pricing.AccumulateMoney(&total, leg.Fare, 1); err != nil {
			return err
		}
	}
	q.Plans = plans
	q.TotalShipping = total
	q.QuoteID = shippingQuoteIDFor(q.Legs, q.Allocations, total, quoteDestinationKey(d))
	return nil
}

func quoteFingerprint(v any) string {
	b, _ := json.Marshal(v)
	return fmt.Sprintf("%x", sha256.Sum256(b))
}
func shippingFailure() error { return &tapinQuoteError{Message: tapinMsgUnreachable} }
func carrierFailure(err error) error {
	if errors.Is(err, dependencybudget.ErrOverloaded) {
		return err
	}
	var ue *tapin.UpstreamError
	if errors.As(err, &ue) {
		if ue.Status == tapin.StatusServiceNotActivated {
			return &tapinQuoteError{Message: "سرویس پست در حساب تاپین مبدأ فعال نیست."}
		}
		if ue.Status == 300 {
			return &tapinQuoteError{Message: "تاپین اطلاعات بسته یا گیرنده را نپذیرفت. کد پستی و نشانی را بررسی کنید."}
		}
		return &tapinQuoteError{Message: tapinProviderMessage(ue.Status)}
	}
	return shippingFailure()
}

func quoteOrigin(ctx context.Context, repo *repository.TapinRepository, lines []shippingQuoteLine, d shippingQuoteDestination) ([]domain.ShippingPlan, error) {
	x := lines[0]
	var creds repository.SupplierTapinCredentials
	var city int
	var err error
	if x.Fulfillment == "supplier_direct" {
		creds, err = repo.GetSupplierCredentials(ctx, x.SupplierID)
		if err != nil {
			return nil, shippingFailure()
		}
		if !creds.Connected() {
			return nil, &tapinQuoteError{Message: "تاپین تأمین‌کننده برای این کالا تنظیم نشده است. با فروشگاه تماس بگیرید."}
		}
		origin, e := repo.GetSupplierWarehouseGeo(ctx, x.SupplierWarehouseID)
		if e != nil || origin == nil {
			return nil, &tapinQuoteError{Message: tapinMsgOriginUnmapped}
		}
		city = origin.TapinCityID
	} else {
		creds.ShopID = strings.TrimSpace(os.Getenv("TAPIN_PLATFORM_SHOP_ID"))
		creds.Token = strings.TrimSpace(os.Getenv("TAPIN_PLATFORM_TOKEN"))
		if creds.ShopID == "" && creds.Token == "" {
			creds.ShopID, creds.Token, err = repo.GetPlatformPostCatalogueCredentials(ctx)
		}
		if err != nil || !creds.Connected() {
			return nil, &tapinQuoteError{Message: "اتصال تاپین انبار مرکزی تنظیم نشده است. با فروشگاه تماس بگیرید."}
		}
		city, err = repo.WarehouseCity(ctx, x.WarehouseID)
	}
	if err != nil || city <= 0 {
		return nil, &tapinQuoteError{Message: tapinMsgOriginUnmapped}
	}
	province, dest, ok, err := repo.ResolveDestinationGeo(ctx, d.Province, d.City)
	if err != nil || !ok || province <= 0 || dest <= 0 {
		return nil, &tapinQuoteError{Message: tapinMsgDestUnmapped}
	}
	service := 2
	if city == dest {
		service = 7
	}
	client := newTapinClient()
	local, err := repo.ListActiveBoxes(ctx)
	if err != nil {
		return nil, shippingFailure()
	}
	boxes, err := packCart(lines, local, 6000, false)
	if err == nil {
		plan, e := priceParcel(ctx, client, creds, boxes[0], "tipax", d, province, dest, service)
		if e == nil {
			return []domain.ShippingPlan{plan}, nil
		}
		if !tapin.IsServiceNotActivated(e) {
			return nil, carrierFailure(e)
		}
	} else if err != errNoFit {
		return nil, err
	}
	// Only a definitive activation refusal or physical ineligibility can
	// select Post. Never hide authentication, geo or transport failures.
	catalog, e := client.PostPackingBoxes(ctx, creds.Token, creds.ShopID)
	if e != nil {
		return nil, carrierFailure(e)
	}
	boxes, e = packCart(lines, postBoxes(catalog), 30000, true)
	if e != nil {
		return nil, e
	}
	var plans []domain.ShippingPlan
	for _, b := range boxes {
		plan, e := priceParcel(ctx, client, creds, b, "post", d, province, dest, service)
		if e != nil {
			return nil, carrierFailure(e)
		}
		plans = append(plans, plan)
	}
	return plans, nil
}

func priceParcel(ctx context.Context, client *tapin.Client, creds repository.SupplierTapinCredentials, b packedBox, carrier string, d shippingQuoteDestination, province, dest, service int) (domain.ShippingPlan, error) {
	origin, _ := legOrigin(b.lines[0])
	plan := domain.ShippingPlan{Origin: origin, Supplier: creds.SupplierID, ShopFingerprint: quoteFingerprint(creds.ShopID)}
	p := &plan.Parcel
	*p = domain.ShippingParcel{Service: carrier, BoxID: b.box.ID, Length: b.box.LengthCm, Width: b.box.WidthCm, Height: b.box.HeightCm, Weight: b.grams}
	products, _, _, err := checkedTapinGoods(b.lines)
	if err != nil {
		return plan, err
	}
	for _, x := range b.lines {
		p.Count += x.Quantity
		plan.Items = append(plan.Items, domain.ParcelItem{Product: x.ProductID, Variant: x.VariantID, Quantity: x.Quantity, Weight: x.WeightG, Value: x.UnitPriceToman})
	}
	var rial int64
	if carrier == "tipax" {
		p.Packaging = max(0, 1000-b.grams)
		request := tapin.TipaxCheckPriceRequest{ShopID: creds.ShopID, ReceiverProvinceID: province, ReceiverCityID: dest, ProductTypeID: 1, PackingTypeID: 2, PaymentType: 10, ServiceType: service, DeliveryType: 10, PickupType: 20, Products: products, Length: p.Length, Width: p.Width, Height: p.Height, PackageWeight: p.Packaging}
		res, e := client.TipaxCheckPrice(ctx, creds.Token, request)
		if e != nil {
			return plan, e
		}
		rial = res.TotalSendPrice
	} else {
		id, e := strconv.Atoi(b.box.ID)
		if e != nil {
			return plan, e
		}
		first, last := splitReceiverName(d.FullName)
		req := tapin.PostQuoteRequest{ShopID: creds.ShopID, Province: province, City: dest, BoxID: id, FirstName: first, LastName: last, Mobile: d.Mobile, Address: d.Address, PostalCode: d.PostalCode, Employee: -1, Payment: 1, OrderType: 1, PacketType: 2, Insurance: true}
		for _, prod := range products {
			req.Products = append(req.Products, tapin.PostProduct{Count: prod.Count, Price: prod.AmountPerCount, Weight: prod.WeightPerCount, Title: "کالا"})
		}
		rial, e = client.PostCheckPrice(ctx, creds.Token, req)
		if e != nil {
			return plan, e
		}
	}
	if rial <= 0 || rial > pricing.MaxTransportMoney {
		return plan, pricing.ErrInvalidMoney
	}
	p.Fare = rialToToman(rial)
	return plan, nil
}
