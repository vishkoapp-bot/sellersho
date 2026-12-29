package main

import (
	"database/sql"
	"errors"
	"net/http"
	"strings"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
)

// Reconcile only the locked attempt belonging to this shipment. A lookup can
// confirm readiness, while an empty result never permits resubmission.
func handleSupplierTapinReconciliation(w http.ResponseWriter, r *http.Request, shipmentID string, shipments *repository.SupplierShipmentRepository, tapinRepo *repository.TapinRepository) {
	w.Header().Set("Cache-Control", "no-store")
	ctx := r.Context()
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		t01WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}
	supplierID, _ := ctx.Value(supplierIDKey).(string)
	if supplierID == "" && claims.HasDirectCapability("admin") {
		supplierID = r.URL.Query().Get("supplierId")
	}
	if supplierID == "" {
		t01WriteJSON(w, http.StatusForbidden, map[string]string{"error": "Supplier scope required"})
		return
	}
	current, err := shipments.GetShipmentProgress(ctx, supplierID, shipmentID)
	if errors.Is(err, sql.ErrNoRows) {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "مرسوله پیدا نشد."})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if current.Tapin != "unresolved" || current.Status != "processing" {
		t01WriteJSON(w, http.StatusOK, current)
		return
	}
	attempt, err := tapinRepo.GetTapinRegisterAttempt(ctx, supplierID, shipmentID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if attempt == nil || !attempt.PrepareOnly || attempt.Reference == "" || attempt.ShopID == "" {
		t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "مرجع این ثبت در سلرشو موجود نیست. برای تطبیق مرسوله با پشتیبانی هماهنگ کنید."})
		return
	}
	// Tapin's Post contract has no safe lookup by the local manual_id in the
	// public API. Never send a Post attempt to Tipax's reconciliation endpoint:
	// a provider timeout is an unknown outcome and must remain locked until an
	// operator verifies the Post panel (or a future Post reconciliation contract
	// is added).
	if strings.EqualFold(strings.TrimSpace(attempt.Service), "post") {
		t01WriteJSON(w, http.StatusConflict, map[string]interface{}{
			"error":     "نتیجهٔ ثبت مرسولهٔ پست تاپین مشخص نیست؛ ابتدا وضعیت آن را در پنل تاپین بررسی کنید.",
			"outcome":   "unknown",
			"retryable": false,
		})
		return
	}
	creds, err := tapinRepo.RegistrationCredentials(ctx, supplierID, attempt.WarehouseID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if !creds.Connected() || creds.ShopID != attempt.ShopID {
		t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "برای استعلام باید همان فروشگاه تاپینِ زمان ثبت متصل باشد."})
		return
	}
	result, err := newTapinClient().TipaxLookupReadyRegistration(ctx, creds.Token, attempt.ShopID, attempt.Reference)
	if err != nil {
		t01WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "تاپین به استعلام مرسوله پاسخ قابل استفاده نداد. دوباره وضعیت را بررسی کنید."})
		return
	}
	if result != nil {
		registration := &repository.TapinRegistration{Service: "tipax", BoxID: attempt.BoxID, Status: result.Status, Attempt: attempt}
		err := shipments.PrepareShipping(ctx, supplierID, shipmentID, "tapin-tipax", result.ContractCode, claims.UserID, registration)
		if errors.Is(err, repository.ErrShipmentState) || errors.Is(err, repository.ErrTrackingNumberInUse) {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "تطبیق شمارهٔ رهگیری نیاز به بررسی وضعیت سفارش در پشتیبانی دارد."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
	}
	current, err = shipments.GetShipmentProgress(ctx, supplierID, shipmentID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, current)
}
