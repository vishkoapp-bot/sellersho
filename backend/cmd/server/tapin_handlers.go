package main

// Tapin completion handlers (gaps 1, 2, 3): the admin box-catalogue
// editor endpoints, the supplier parcel-label proxy, and the
// ship-with-Tapin registration core used by the supplier shipping
// submission. All upstream calls go through internal/tapin, whose
// contracts are captured verbatim in
// ~/workspace/tapin-spec/tapin-contract-capture.md.
//
// The shipment submission and parcel label paths are implemented for Tipax.
// The separate read-only Post catalogue does not register shipments.

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
	"github.com/google/uuid"
)

// --- Admin: box catalogue ------------------------------------------

// handleT01AdminSettingsTapinBoxes serves GET/PUT
// /api/v1/admin/settings/tapin-boxes (admin role, enforced by the
// route). GET returns the full catalogue (inactive included) plus
// the platform default box id; PUT upserts the edited list. Boxes
// are never hard-deleted here: deactivation is the removal path, so
// the tapin_box_id recorded on past shipments always resolves.
func handleT01AdminSettingsTapinBoxes(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	w.Header().Set("Content-Type", "application/json")
	if db == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	repo := repository.NewTapinRepository(db)
	switch r.Method {
	case http.MethodGet:
		boxes, err := repo.ListBoxes(r.Context())
		if err != nil {
			writeInternalError(w, err)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":      true,
			"boxes":        boxes,
			"defaultBoxId": repo.DefaultBoxID(r.Context()),
		})
	case http.MethodPut, http.MethodPatch:
		var req struct {
			Boxes []tapin.Box `json:"boxes"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
			return
		}
		for _, b := range req.Boxes {
			if strings.TrimSpace(b.ID) == "" || strings.TrimSpace(b.Title) == "" ||
				b.LengthCm <= 0 || b.WidthCm <= 0 || b.HeightCm <= 0 ||
				(b.MaxWeightGrams != nil && *b.MaxWeightGrams <= 0) {
				http.Error(w, `{"error":"Invalid box entry: id, title and positive dimensions are required"}`, http.StatusBadRequest)
				return
			}
		}
		if err := repo.ReplaceBoxes(r.Context(), req.Boxes); err != nil {
			writeInternalError(w, err)
			return
		}
		boxes, err := repo.ListBoxes(r.Context())
		if err != nil {
			writeInternalError(w, err)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":      true,
			"boxes":        boxes,
			"defaultBoxId": repo.DefaultBoxID(r.Context()),
		})
	default:
		writeMethodNotAllowed(w)
	}
}

// --- Supplier: parcel label -----------------------------------------

// handleSupplierTapinLabel serves GET
// /api/v1/supplier/shipments/:id/tapin-label for a saved Tipax registration.
func handleSupplierTapinLabel(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentID string,
	supplierRepo *repository.SupplierRepository,
	tapinRepo *repository.TapinRepository,
) {
	w.Header().Set("Cache-Control", "no-store")
	supplierID := getSupplierIDFromContext(r, supplierRepo)
	if claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims); ok && claims != nil && claims.HasDirectCapability("admin") {
		if q := r.URL.Query().Get("supplierId"); q != "" {
			supplierID = q
		}
	}
	if supplierID == "" {
		t01WriteJSON(w, http.StatusForbidden, map[string]string{"error": "دسترسی تأمین‌کننده برقرار نیست."})
		return
	}
	state, err := tapinRepo.GetShipmentTapinLabelInfo(ctx, supplierID, shipmentID)
	if errors.Is(err, sql.ErrNoRows) {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "مرسوله پیدا نشد."})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if state.OrderCancelled {
		t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "سفارش لغو شده و برچسب آن قابل دریافت نیست."})
		return
	}
	if !state.Registered || state.Service == "" || state.Carrier != "tapin-"+state.Service || strings.TrimSpace(state.TrackingNumber) == "" {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "این مرسوله با تاپین ثبت نشده است."})
		return
	}
	if state.Service != "tipax" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusNotImplemented)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"error":  "not_implemented",
			"detail": "برچسب سرویس پست تاپین هنوز در دسترس نیست؛ قرارداد آن در پنل تاپین (یکپارچه‌سازی ← وب سرویس) است و هنوز دریافت نشده است.",
		})
		return
	}
	creds, err := tapinRepo.GetSupplierCredentials(ctx, supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if !creds.Connected() {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اتصال تاپین تنظیم نشده است."})
		return
	}
	if state.ShopID != "" && state.ShopID != creds.ShopID {
		t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "برای دریافت برچسب، همان فروشگاه تاپینِ زمان ثبت را متصل کنید."})
		return
	}
	client := newTapinClient()
	hash, err := client.TipaxFilterHashRaw(ctx, creds.Token, creds.ShopID, state.TrackingNumber)
	if err != nil || hash == "" {
		if !writeDependencyOverload(w, err) {
			t01WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "برچسب این مرسوله از تاپین دریافت نشد."})
		}
		return
	}
	status, _, body, err := client.GetRaw(ctx, creds.Token, tapin.TipaxLabelPath(hash))
	if err != nil || status != http.StatusOK {
		if !writeDependencyOverload(w, err) {
			t01WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "دریافت فایل برچسب از تاپین انجام نشد."})
		}
		return
	}
	contentType := http.DetectContentType(bytes.TrimPrefix(body, []byte{0xef, 0xbb, 0xbf}))
	var extension string
	switch contentType {
	case "application/pdf":
		extension = "pdf"
	case "text/html; charset=utf-8":
		extension = "html"
		w.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'")
	case "image/png":
		extension = "png"
	case "image/jpeg":
		extension = "jpg"
	default:
		t01WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "تاپین فایل برچسب معتبر برنگرداند."})
		return
	}
	w.Header().Set("Content-Type", contentType)
	w.Header().Set("Content-Disposition", `attachment; filename="tapin-label.`+extension+`"`)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	_, _ = w.Write(body)
}

// --- Supplier: ship-with-Tapin registration --------------------------

// tapinSubmitOutcome is what the shipping-submission handler writes:
// an HTTP status plus the JSON body.
type tapinSubmitOutcome struct {
	Status int
	Body   map[string]interface{}
}

func tapinOutcome(status int, body map[string]interface{}) tapinSubmitOutcome {
	return tapinSubmitOutcome{Status: status, Body: body}
}

// splitReceiverName splits the order's single full-name string into
// Tapin's first/last fields. Tapin's own payloads render empty name
// parts as "-" (guide p.24), mirrored here for a single-name
// receiver.
func splitReceiverName(full string) (first, last string) {
	parts := strings.Fields(strings.TrimSpace(full))
	if len(parts) == 0 {
		return "-", "-"
	}
	if len(parts) == 1 {
		return parts[0], "-"
	}
	return parts[0], strings.Join(parts[1:], " ")
}

// submitShippingViaTapin registers the supplier's Tipax shipment and records
// its provider tracking code through the same shipping states as manual entry.
//
// Failure discipline:
//   - Everything is validated BEFORE the upstream call; the Tipax
//     1-6kg total-weight guard (guide pp.3, 20) answers 422 locally.
//   - An envelope failure is a DEFINITE rejection: 502 with the
//     upstream message verbatim, zero state change, and the
//     unknown-outcome guard (tapin_register_attempted_at, migration
//     202610250012) is cleared so a retry is safe.
//   - A transport failure leaves the outcome UNKNOWN: the guard
//     stays stamped, so a blind retry answers 409 instead of
//     double-registering upstream.
//   - A shipment already carrying a Tapin tracking code answers 409.
func submitShippingViaTapin(
	ctx context.Context,
	supplierID, orderID, service, requestedBoxID, actorUserID string,
	shipmentRepo *repository.SupplierShipmentRepository,
	orderRepo *repository.OrderRepository,
	tapinRepo *repository.TapinRepository,
	prepare ...bool,
) tapinSubmitOutcome {
	prepareOnly := len(prepare) > 0 && prepare[0]
	if service == "post" {
		// Postal registration uses a separate Tapin API contract.
		return tapinOutcome(http.StatusNotImplemented, map[string]interface{}{
			"error":  "not_implemented",
			"detail": "ثبت مرسوله با پست تاپین در سلرشو فعلاً فعال نیست. سرویس موجود برای ثبت با تاپین، تیپاکس است.",
		})
	}
	if service != "tipax" {
		return tapinOutcome(http.StatusBadRequest, map[string]interface{}{
			"error": "سرویس تاپین نامعتبر است.",
		})
	}
	creds, err := tapinRepo.GetSupplierCredentials(ctx, supplierID)
	if err != nil {
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	if !creds.Connected() {
		return tapinOutcome(http.StatusBadRequest, map[string]interface{}{
			"error": "اتصال تاپین تنظیم نشده است. ابتدا شناسه فروشگاه و توکن تاپین را ذخیره کنید.",
		})
	}
	order, err := orderRepo.GetOrderByID(ctx, orderID)
	if err != nil || order == nil {
		return tapinOutcome(http.StatusNotFound, map[string]interface{}{"error": "Order not found"})
	}
	state, err := tapinRepo.GetShipmentTapinState(ctx, supplierID, orderID)
	if err != nil {
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	if state == nil {
		return tapinOutcome(http.StatusNotFound, map[string]interface{}{"error": "Shipment not found"})
	}
	if state.TrackingNumber != "" && strings.HasPrefix(state.Carrier, "tapin-") {
		return tapinOutcome(http.StatusConflict, map[string]interface{}{
			"error": "این مرسوله قبلاً با تاپین ثبت شده است.",
			"tapin": map[string]interface{}{
				"service": state.TapinService, "boxId": state.TapinBoxID,
				"trackingNumber": state.TrackingNumber,
			},
		})
	}
	if state.TapinRegisterAttempted {
		return tapinRegistrationUnresolved(http.StatusConflict)
	}
	if state.Status != "processing" && (prepareOnly || state.Status != "pending") {
		return tapinOutcome(http.StatusConflict, map[string]interface{}{
			"error": "Shipment is not ready for shipping",
		})
	}
	lines, err := tapinRepo.ListSupplierOrderLines(ctx, orderID, supplierID)
	if err != nil {
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	if len(lines) == 0 {
		return tapinOutcome(http.StatusBadRequest, map[string]interface{}{
			"error": "برای این سفارش کالایی از شما یافت نشد.",
		})
	}
	destProvinceID, destCityID, ok, err := tapinRepo.ResolveDestinationGeo(ctx, order.CustomerProvince, order.CustomerCity)
	if err != nil {
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	if !ok {
		return tapinOutcome(http.StatusBadRequest, map[string]interface{}{"error": tapinMsgDestUnmapped})
	}
	// A single provider parcel has one persisted pickup identity. Unknown or
	// multi-pickup historical purchases require explicit fulfillment recovery.
	originID, originErr := repository.SingleSupplierPickupOrigin(lines)
	if originErr != nil {
		return tapinOutcome(http.StatusConflict, map[string]interface{}{"error": "fulfillment_origin_reconciliation_required"})
	}
	origin, originErr := tapinRepo.GetSupplierWarehouseGeo(ctx, originID)
	if originErr != nil {
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	if origin == nil || origin.TapinCityID <= 0 || origin.TapinProvinceID <= 0 {
		return tapinOutcome(http.StatusBadRequest, map[string]interface{}{"error": tapinMsgOriginUnmapped})
	}
	serviceType := 2 // inter-city
	if origin.TapinCityID == destCityID {
		serviceType = 7 // intra-city
	}
	goods := make([]shippingQuoteLine, len(lines))
	for i, line := range lines {
		goods[i] = shippingQuoteLine{Quantity: line.Quantity, WeightG: line.WeightGrams, UnitPriceToman: line.FinalUnitPrice}
	}
	products, goodsWeight, _, goodsErr := checkedTapinGoods(goods)
	if goodsErr != nil {
		return tapinOutcome(http.StatusUnprocessableEntity, map[string]interface{}{
			"code":  "tapin_invalid_goods",
			"error": "وزن، تعداد یا مبلغ یکی از اقلام برای ثبت مرسوله معتبر نیست. با پشتیبانی تماس بگیرید.",
		})
	}
	for i, line := range lines {
		products[i].Title = strings.TrimSpace(line.Title + " " + line.VariantName + " " + line.VariantSPNC)
	}
	// Guide pp.3/20: total Tipax weight must be 1000-6000 g. Under
	// 1kg the guide says to enter 1kg — the padding rides in
	// package_weight; over 6kg is rejected BEFORE any upstream call.
	packageWeight := 0
	if goodsWeight < 1000 {
		packageWeight = int(1000 - goodsWeight)
	}
	if goodsWeight+int64(packageWeight) > 6000 {
		return tapinOutcome(http.StatusUnprocessableEntity, map[string]interface{}{
			"error": "وزن مجموع مرسوله برای تیپاکس باید بین ۱ تا ۶ کیلوگرم باشد.",
		})
	}
	// Record the local packing choice using the active catalogue. The Tipax
	// provider request uses packing_type_id and the guide's parcel dimensions.
	boxID := strings.TrimSpace(requestedBoxID)
	if boxID != "" {
		active, aerr := tapinRepo.ListActiveBoxes(ctx)
		if aerr != nil {
			return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
		}
		found := false
		for _, b := range active {
			if b.ID == boxID {
				found = true
				break
			}
		}
		if !found {
			return tapinOutcome(http.StatusBadRequest, map[string]interface{}{
				"error": "جعبه انتخاب‌شده در کاتالوگ جعبه‌های تاپین نیست.",
			})
		}
	} else {
		pick, _, perr := tapinRepo.PickBoxForParcel(ctx,
			tapinDimensionCM(state.PackagingLengthMM), tapinDimensionCM(state.PackagingWidthMM), tapinDimensionCM(state.PackagingHeightMM),
			int(goodsWeight)+packageWeight)
		if perr != nil {
			return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
		}
		boxID = pick.ID
	}
	attempt := repository.TapinRegisterAttempt{
		ShopID: creds.ShopID, Reference: order.OrderNumber + "-" + strings.ReplaceAll(uuid.NewString(), "-", "")[:16],
		BoxID: boxID, PrepareOnly: prepareOnly,
	}
	firstName, lastName := splitReceiverName(order.CustomerFullName)
	req := tapin.TipaxRegisterRequest{
		ShopID:             creds.ShopID,
		ReceiverProvinceID: destProvinceID,
		ReceiverCityID:     destCityID,
		ReceiverFirstName:  firstName,
		ReceiverLastName:   lastName,
		ReceiverMobile:     order.CustomerPhone,
		ReceiverAddress:    order.CustomerAddress,
		ReceiverPlaque:     "-",
		ReceiverUnit:       "-",
		ReceiverFloor:      "-",
		ReceiverPostalCode: order.CustomerPostalCode,
		ProductTypeID:      1, // general/package
		PackingTypeID:      2, // «نیاز به بسته بندی ندارد» — the seller packs
		PaymentType:        10,
		ServiceType:        serviceType,
		DeliveryType:       10,
		PickupType:         20,
		EnableLabelPrivacy: false,
		Products:           products,
		RegisterType:       2, // ready-to-send: auto price inquiry + final (guide p.20)
		ManualID:           attempt.Reference,
		PackageWeight:      packageWeight,
		Length:             5, // Tipax simplification (guide p.20)
		Width:              5,
		Height:             5,
	}
	// Stamp the unknown-outcome guard BEFORE the call (migration
	// 202610250012 semantics).
	if err := tapinRepo.MarkTapinRegisterAttempted(ctx, state.ID, attempt); err != nil {
		if errors.Is(err, repository.ErrTapinAttemptConflict) {
			return tapinRegistrationUnresolved(http.StatusConflict)
		}
		return tapinOutcome(http.StatusInternalServerError, map[string]interface{}{"error": "Internal server error"})
	}
	res, callErr := newTapinClient().TipaxRegisterOrder(ctx, creds.Token, req)
	if callErr != nil {
		if errors.Is(callErr, dependencybudget.ErrOverloaded) {
			// Admission failed before an outbound send; release only this proven no-send guard.
			if err := tapinRepo.ClearTapinRegisterAttempted(ctx, state.ID); err != nil {
				return tapinRegistrationUnresolved(http.StatusServiceUnavailable)
			}
			return tapinOutcome(http.StatusServiceUnavailable, map[string]interface{}{"error": "سرویس موقتاً شلوغ است؛ کمی بعد دوباره تلاش کنید.", "retryable": true})
		}

		var ue *tapin.UpstreamError
		if errors.As(callErr, &ue) {
			switch ue.Status {
			case tapin.StatusTokenNotFound, tapin.StatusForbidden, tapin.StatusNoShopSelected, tapin.StatusServiceNotActivated:
				// The provider rejected the credentials or service before registration.
			default:
				return tapinRegistrationUnresolved(http.StatusBadGateway)
			}
			if err := tapinRepo.ClearTapinRegisterAttempted(ctx, state.ID); err != nil {
				return tapinRegistrationUnresolved(http.StatusBadGateway)
			}
			return tapinOutcome(http.StatusBadGateway, map[string]interface{}{
				"error": ue.Message, "tapinError": true, "providerCode": ue.Status,
			})
		}
		// Unknown outcome: the guard stays stamped; a retry answers
		// 409 (above) instead of double-registering.
		return tapinRegistrationUnresolved(http.StatusBadGateway)
	}
	carrier := "tapin-tipax"
	registration := repository.TapinRegistration{Service: service, BoxID: boxID, Status: res.Status, Attempt: &attempt}
	next := "shipped"
	var saveErr error
	if prepareOnly {
		next = "ready"
		saveErr = shipmentRepo.PrepareShipping(ctx, supplierID, state.ID, carrier, res.ContractCode, actorUserID, &registration)
	} else {
		saveErr = shipmentRepo.SubmitTapinShipping(ctx, supplierID, state.ID, res.ContractCode, actorUserID, registration)
	}
	if saveErr != nil {
		// The Tapin order EXISTS upstream but the local state machine
		// refused the transition. Surface the barcode so nothing is
		// lost; the guard stays stamped for manual reconciliation.
		return tapinOutcome(http.StatusConflict, map[string]interface{}{
			"error": "مرسوله در تاپین ثبت شد اما ثبت محلی آن کامل نشد؛ کد رهگیری را نگه دارید و با پشتیبانی در میان بگذارید.",
			"tapin": map[string]interface{}{
				"service": service, "boxId": boxID, "trackingNumber": res.ContractCode,
			},
		})
	}
	return tapinOutcome(http.StatusOK, map[string]interface{}{
		"success":        true,
		"message":        "مرسوله در تاپین ثبت شد و کد رهگیری صادر شد.",
		"carrier":        carrier,
		"trackingNumber": res.ContractCode,
		"status":         next,
		"tapin": map[string]interface{}{
			"service": service, "boxId": boxID, "trackingNumber": res.ContractCode,
		},
	})
}

func tapinRegistrationUnresolved(status int) tapinSubmitOutcome {
	return tapinOutcome(status, map[string]interface{}{
		"error":      "نتیجهٔ ثبت مرسوله در تاپین مشخص نیست. وضعیت مرسوله را در پنل تاپین بررسی کن و برای ادامه با پشتیبانی هماهنگ کن.",
		"tapinError": true,
		"outcome":    "unknown",
		"retryable":  false,
	})
}
