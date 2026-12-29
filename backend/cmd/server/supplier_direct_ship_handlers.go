package main

import (
	"context"
	"crypto/subtle"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
)

// handleGetPendingShipments handles GET /api/v1/supplier/shipments/pending
func handleGetPendingShipments(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentRepo *repository.SupplierShipmentRepository,
	supplierRepo *repository.SupplierRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	if !claims.HasDirectCapability("supplier") && !claims.HasDirectCapability("admin") {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}

	supplierID := ""
	if claims.HasCapability("supplier") {
		supplierID = getSupplierIDFromContext(r, supplierRepo)
	} else if claims.HasCapability("admin") {
		supplierID = r.URL.Query().Get("supplierId")
	}

	opts, perr := parseListPage(r)
	if perr != nil {
		http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
		return
	}
	page, err := shipmentRepo.GetPendingShipmentsPage(ctx, supplierID, opts)
	if err != nil {
		if isInvalidCursorError(err) {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	shipments := page.Items

	for _, s := range shipments {
		_ = shipmentRepo.LogShipmentAudit(ctx, s.ID, claims.UserID, "viewed_pending_shipments")
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"shipments":  shipments,
		"nextCursor": page.NextCursor,
		"hasMore":    page.HasMore,
		"limit":      page.Limit,
	})
}

// handleGetSupplierShipments handles GET /api/v1/supplier/shipments
func handleGetSupplierShipments(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentRepo *repository.SupplierShipmentRepository,
	supplierRepo *repository.SupplierRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	if !claims.HasCapability("supplier") && !claims.HasCapability("admin") {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}

	supplierID := ""
	if claims.HasCapability("supplier") {
		supplierID = getSupplierIDFromContext(r, supplierRepo)
	} else if claims.HasCapability("admin") {
		supplierID = r.URL.Query().Get("supplierId")
	}

	status := r.URL.Query().Get("status")
	opts, perr := parseListPage(r)
	if perr != nil {
		http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
		return
	}
	page, err := shipmentRepo.GetShipmentsPage(ctx, supplierID, status, opts)
	if err != nil {
		if isInvalidCursorError(err) {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	shipments := page.Items

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"shipments":  shipments,
		"nextCursor": page.NextCursor,
		"hasMore":    page.HasMore,
		"limit":      page.Limit,
	})
}

// handleMarkShipmentShipped handles POST /api/v1/supplier/shipments/:id/ship
func handleMarkShipmentShipped(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentID string,
	shipmentRepo *repository.SupplierShipmentRepository,
	orderRepo *repository.OrderRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	_ = orderRepo // aggregate order transitions are handled transactionally by SubmitShipping.
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	if !claims.HasCapability("supplier") && !claims.HasCapability("admin") {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}

	var req struct {
		Carrier        string  `json:"carrier"`
		TrackingNumber string  `json:"trackingNumber"`
		Notes          *string `json:"notes,omitempty"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	req.Carrier = strings.TrimSpace(req.Carrier)
	req.TrackingNumber = strings.TrimSpace(req.TrackingNumber)
	if req.Carrier == "" || req.TrackingNumber == "" || len([]rune(req.Carrier)) > 100 || len([]rune(req.TrackingNumber)) > 255 || strings.HasPrefix(strings.ToUpper(req.TrackingNumber), "TRK-POST-") {
		http.Error(w, `{"error":"Carrier and trackingNumber are required"}`, http.StatusBadRequest)
		return
	}

	supplierID := getSupplierIDFromContext(r, nil)
	if claims.HasDirectCapability("admin") {
		supplierID = r.URL.Query().Get("supplierId")
	}
	if supplierID == "" {
		http.Error(w, `{"error":"Supplier scope required"}`, http.StatusForbidden)
		return
	}

	shipment, err := shipmentRepo.GetShipmentByIDSupplier(ctx, shipmentID, supplierID)
	if err != nil || shipment == nil {
		http.Error(w, `{"error":"Shipment not found"}`, http.StatusNotFound)
		return
	}

	if shipment.TrackingNumber == nil || shipment.Carrier == nil || *shipment.TrackingNumber != strings.TrimSpace(req.TrackingNumber) || *shipment.Carrier != strings.TrimSpace(req.Carrier) {
		t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "ابتدا کد رهگیری این مرسوله را ثبت کنید."})
		return
	}
	err = shipmentRepo.ConfirmHandover(ctx, supplierID, shipmentID, claims.UserID)
	if err != nil {
		if errors.Is(err, repository.ErrShipmentTapinRegistrationPending) {
			t01WriteJSON(w, http.StatusConflict, tapinRegistrationUnresolved(http.StatusConflict).Body)
			return
		}
		if errors.Is(err, repository.ErrTrackingNumberInUse) {
			http.Error(w, `{"error":"کد رهگیری قبلاً برای مرسولهٔ دیگری ثبت شده است"}`, http.StatusConflict)
			return
		}
		if errors.Is(err, repository.ErrShipmentState) {
			http.Error(w, `{"error":"Shipment is not ready for shipping"}`, http.StatusConflict)
			return
		}
		if repository.IsMissingShipment(err) {
			http.Error(w, `{"error":"Shipment not found"}`, http.StatusNotFound)
			return
		}
		writeInternalError(w, err)
		return
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"message": "Shipment marked as shipped successfully",
		"shipment": map[string]interface{}{
			"id":             shipmentID,
			"orderId":        shipment.OrderID,
			"carrier":        req.Carrier,
			"trackingNumber": req.TrackingNumber,
			"status":         "shipped",
		},
	})
}

// handleGetOrderTracking handles GET /api/v1/orders/:orderId/tracking
func handleGetOrderTracking(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	orderID string,
	orderRepo *repository.OrderRepository,
	shipmentRepo *repository.SupplierShipmentRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	if orderRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}

	order, err := orderRepo.GetOrderByID(ctx, orderID)
	if err != nil || order == nil {
		order, err = orderRepo.GetOrderByNumber(ctx, orderID)
	}
	if err != nil || order == nil {
		order, err = orderRepo.GetOrderByTrackingCode(ctx, orderID)
	}
	if err != nil || order == nil {
		http.Error(w, `{"error":"Order not found"}`, http.StatusNotFound)
		return
	}

	claims, authenticated := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !authenticated || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}
	supplierScoped := false
	if claims.HasCapability("admin") {
		// Admin access remains governed by the route capability middleware.
	} else {
		operationalAccess := false
		for _, capability := range []string{"seller", "supplier"} {
			if !claims.HasCapability(capability) {
				continue
			}
			allowed, err := orderRepo.CanReadOperationalTracking(ctx, order.ID, claims.UserID, capability)
			if err != nil {
				writeInternalError(w, err)
				return
			}
			if allowed {
				operationalAccess = true
				if capability == "supplier" {
					supplierScoped = true
				}
				break
			}
		}
		customerAccess := claims.HasCapability("customer") && order.CustomerUserID != nil && *order.CustomerUserID == claims.UserID
		if !operationalAccess && !customerAccess {
			http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
			return
		}
	}
	response := map[string]interface{}{
		"success":           true,
		"orderId":           order.ID,
		"orderNumber":       order.OrderNumber,
		"fulfillmentMethod": order.FulfillmentMethod,
		"status":            order.Status,
	}

	if supplierScoped && shipmentRepo != nil {
		// A supplier party sees ONLY its own leg. The previous code used the
		// unscoped latest-shipment lookup here, so on a multi-supplier order
		// supplier A was shown supplier B's carrier/tracking once B shipped
		// later (or instead). For mixed orders this also replaces the
		// warehouse leg's code with the supplier's own leg.
		shipment, err := shipmentRepo.GetShipmentByOrderIDForUser(ctx, order.ID, claims.UserID)
		if err == nil && shipment != nil {
			response["tracking"] = map[string]interface{}{
				"carrier":        shipment.Carrier,
				"trackingNumber": shipment.TrackingNumber,
				"shippedAt":      shipment.ShippedAt,
				"deliveredAt":    shipment.DeliveredAt,
				"status":         shipment.Status,
			}
		} else {
			// No own shipment (unreachable after CanReadOperationalTracking
			// passed, but fail closed): never fall back to another leg.
			response["tracking"] = map[string]interface{}{
				"carrier":        "در انتظار ارسال تأمین‌کننده",
				"trackingNumber": "",
				"status":         "pending",
			}
		}
	} else if order.FulfillmentMethod == "supplier_direct" && shipmentRepo != nil {
		shipment, err := shipmentRepo.GetShipmentByOrderID(ctx, order.ID)
		if err == nil && shipment != nil {
			response["tracking"] = map[string]interface{}{
				"carrier":        shipment.Carrier,
				"trackingNumber": shipment.TrackingNumber,
				"shippedAt":      shipment.ShippedAt,
				"deliveredAt":    shipment.DeliveredAt,
				"status":         shipment.Status,
			}
		} else {
			response["tracking"] = map[string]interface{}{
				"carrier":        "در انتظار ارسال تأمین‌کننده",
				"trackingNumber": order.TrackingCode,
				"status":         "pending",
			}
		}
	} else {
		response["message"] = "Warehouse fulfillment - tracking from WMS"
		response["tracking"] = map[string]interface{}{
			"carrier":        "پست پیشتاز (انبار مرکزی پلتفرم)",
			"trackingNumber": order.TrackingCode,
			"shippedAt":      order.ShippedAt,
			"status":         order.Status,
		}
	}

	if shipmentRepo != nil && (order.FulfillmentMethod == "supplier_direct" || order.FulfillmentMethod == "mixed") {
		parcels, err := shipmentRepo.OrderParcels(ctx, order.ID, claims.UserID, supplierScoped)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		response["shipments"] = parcels
	}
	json.NewEncoder(w).Encode(response)
}

// handleWebhookTrackingUpdate handles POST /api/v1/webhooks/tracking/update
// It authenticates via the shared secret header X-Webhook-Secret (fail-closed).
// Carrier updates only update shipment & order transit status, NEVER releasing seller profit or referral commission.
func handleWebhookTrackingUpdate(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentRepo *repository.SupplierShipmentRepository,
	orderRepo *repository.OrderRepository,
	expectedSecret string,
) {
	w.Header().Set("Content-Type", "application/json")

	// 1. Authenticate webhook request via X-Webhook-Secret header (Strict Fail-Closed)
	providedSecret := r.Header.Get("X-Webhook-Secret")
	if expectedSecret == "" || subtle.ConstantTimeCompare([]byte(providedSecret), []byte(expectedSecret)) != 1 {
		http.Error(w, `{"error":"Unauthorized: invalid or missing X-Webhook-Secret"}`, http.StatusUnauthorized)
		return
	}

	var req struct {
		TrackingNumber string `json:"trackingNumber"`
		Status         string `json:"status"`
		Carrier        string `json:"carrier,omitempty"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	if req.TrackingNumber == "" || req.Status == "" {
		http.Error(w, `{"error":"TrackingNumber and Status are required"}`, http.StatusBadRequest)
		return
	}

	// 2. Validate allowed carrier webhook transitions
	validStatuses := map[string]bool{
		"shipped":    true,
		"in_transit": true,
		"delivered":  true,
		"failed":     true,
	}
	if !validStatuses[req.Status] {
		http.Error(w, `{"error":"Invalid carrier status. Allowed values: shipped, in_transit, delivered, failed"}`, http.StatusBadRequest)
		return
	}

	shipment, err := shipmentRepo.UpdateShipmentStatus(ctx, req.TrackingNumber, req.Status)
	if err != nil || shipment == nil {
		// Warehouse shipments are stored on orders rather than supplier_shipments.
		// Preserve the supplier path above and only fall back for warehouse orders.
		if orderRepo == nil {
			http.Error(w, `{"error":"Shipment not found for tracking number"}`, http.StatusNotFound)
			return
		}
		order, orderErr := orderRepo.UpdateWarehouseOrderStatusFromCarrier(ctx, req.TrackingNumber, req.Status)
		if orderErr != nil || order == nil {
			http.Error(w, `{"error":"Shipment not found for tracking number"}`, http.StatusNotFound)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":        true,
			"message":        fmt.Sprintf("Delivery status updated to %s", req.Status),
			"trackingNumber": req.TrackingNumber,
			"status":         req.Status,
		})
		return
	}

	// 3. Carrier delivery updates order status WITHOUT releasing profit.
	// Profit release is strictly gated to customer confirmation or the 20-day system dispute lock.
	// Critic fix (Phase 2): 'failed' goes through the same call path as
	// 'delivered' — UpdateOrderStatusFromCarrier maps it to
	// delivery_disputed and notifyCarrierFailed tells the customer.
	// Previously only 'delivered' was wired, so a failed webhook only
	// flipped the shipment row and the customer was never told.
	if (req.Status == "delivered" || req.Status == "failed") && orderRepo != nil && shipment.OrderID != "" {
		_ = orderRepo.UpdateOrderStatusFromCarrier(ctx, shipment.OrderID, req.Status)
	}

	_ = shipmentRepo.LogShipmentAudit(ctx, shipment.ID, "carrier_webhook", "status_"+req.Status)

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":        true,
		"message":        fmt.Sprintf("Delivery status updated to %s", req.Status),
		"trackingNumber": req.TrackingNumber,
		"status":         req.Status,
	})
}

// handleGetSupplierOrders handles GET /api/v1/supplier/orders
func handleGetSupplierOrders(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentRepo *repository.SupplierShipmentRepository,
	supplierRepo *repository.SupplierRepository,
	orderRepo *repository.OrderRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	// Scope comes from the middleware-resolved supplierIDKey (ownership-checked
	// by RequireSupplierAccess), NOT the legacy claims.Role string: an account
	// created as a customer that later becomes a supplier owner keeps
	// role='customer' forever, so Role branching 403s it here. Admins have no
	// supplierIDKey by design and scope via ?supplierId= instead.
	supplierID, _ := ctx.Value(supplierIDKey).(string)
	if supplierID == "" {
		if claims.HasCapability("admin") {
			supplierID = r.URL.Query().Get("supplierId")
		}
		if supplierID == "" {
			http.Error(w, `{"error":"Supplier scope required"}`, http.StatusForbidden)
			return
		}
	}

	opts, perr := parseListPage(r)
	if perr != nil {
		http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
		return
	}
	work := r.URL.Query().Get("work")
	if work == "" {
		work = "all"
	}
	if work != "all" && work != "ready" && work != "incoming" && work != "packing" && work != "dispatch" && work != "overdue" && work != "shipped" && work != "delivered" {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "فیلتر سفارش معتبر نیست."})
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	if len([]rune(search)) > 100 {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "عبارت جست‌وجو حداکثر ۱۰۰ نویسه است."})
		return
	}
	warehouseID := r.URL.Query().Get("warehouseId")
	page, err := shipmentRepo.GetSupplierOrderWorkPage(ctx, supplierID, work, search, warehouseID, opts)
	if err != nil {
		if isInvalidCursorError(err) {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	shipments := page.Items
	// Fetch direct fulfillment lines once for the whole page. Use their
	// quantities for the card totals so warehouse units are excluded.
	var shipmentIDs []string
	for _, s := range shipments {
		shipmentIDs = append(shipmentIDs, s.ID)
	}
	fulfillmentLines, err := shipmentRepo.ListSupplierFulfillmentLinesForShipments(ctx, supplierID, shipmentIDs)
	if err != nil {
		writeInternalError(w, err)
		return
	}

	type OrderItemView struct {
		ID               string                               `json:"id"`
		OrderID          string                               `json:"orderId"`
		OrderNumber      string                               `json:"orderNumber"`
		CustomerName     string                               `json:"customerName"`
		CustomerPhone    string                               `json:"customerPhone"`
		ShippingAddress  domain.ShippingAddress               `json:"shippingAddress"`
		Status           string                               `json:"status"`
		StatusText       string                               `json:"statusText"`
		Carrier          string                               `json:"carrier,omitempty"`
		TrackingNumber   string                               `json:"trackingNumber,omitempty"`
		Tapin            string                               `json:"tapin,omitempty"`
		ShippedAt        string                               `json:"shippedAt,omitempty"`
		CreatedAt        string                               `json:"createdAt"`
		DispatchDueAt    *time.Time                           `json:"dispatchDueAt,omitempty"`
		DispatchEstimate bool                                 `json:"dispatchEstimate,omitempty"`
		ItemCount        int                                  `json:"itemCount"`
		Items            []repository.SupplierFulfillmentLine `json:"items"`

		ShippingFare     *int64                                `json:"shippingFare,omitempty"`
		OriginWarehouses []domain.SupplierOrderOriginWarehouse `json:"originWarehouses"`
	}

	ordersView := make([]OrderItemView, 0)
	for _, s := range shipments {
		statusText := "وضعیت نامشخص"
		switch s.Status {
		case "pending":
			statusText = "ورودی · بررسی موجودی"
		case "stock_issue":
			statusText = "مغایرت موجودی"
		case "processing":
			statusText = "در حال بسته‌بندی"
		case "ready":
			statusText = "آمادهٔ ارسال"
		case "shipped", "in_transit":
			statusText = "ارسال شده"
		case "delivered":
			statusText = "تحویل داده شده"
		case "cancelled":
			statusText = "لغو شده"
		case "awaiting_payment":
			statusText = "پرداخت تکمیل نشده"
		case "failed":
			statusText = "ناموفق"
		}
		shippedAtStr := ""
		if s.ShippedAt != nil {
			shippedAtStr = s.ShippedAt.Format("2006/01/02 15:04")
		}
		carrierStr := ""
		if s.Carrier != nil {
			carrierStr = *s.Carrier
		}
		trackingStr := ""
		if s.TrackingNumber != nil {
			trackingStr = *s.TrackingNumber
		}
		lines := fulfillmentLines[s.ID]
		if lines == nil {
			lines = []repository.SupplierFulfillmentLine{}
		}
		itemCount := 0
		for _, line := range lines {
			itemCount += line.Quantity
		}
		ordersView = append(ordersView, OrderItemView{
			ID:               s.ID,
			OrderID:          s.OrderID,
			OrderNumber:      s.OrderNumber,
			CustomerName:     s.CustomerName,
			CustomerPhone:    s.CustomerPhone,
			ShippingAddress:  s.ShippingAddress,
			Status:           s.Status,
			StatusText:       statusText,
			Carrier:          carrierStr,
			TrackingNumber:   trackingStr,
			Tapin:            s.TapinRegistrationState,
			ShippedAt:        shippedAtStr,
			CreatedAt:        s.CreatedAt.Format("2006/01/02 15:04"),
			DispatchDueAt:    s.DispatchDueAt,
			DispatchEstimate: s.DispatchEstimate,
			OriginWarehouses: s.OriginWarehouses,
			ShippingFare:     s.ShippingFare,
			ItemCount:        itemCount,
			Items:            lines,
		})
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"orders":     ordersView,
		"nextCursor": page.NextCursor,
		"hasMore":    page.HasMore,
		"limit":      page.Limit,
	})
}

// handleSupplierSubmitShipping handles POST /api/v1/supplier/orders/:orderId/shipping
func handleSupplierShipmentProgress(w http.ResponseWriter, r *http.Request, ctx context.Context, shipmentID string, repo *repository.SupplierShipmentRepository) {
	w.Header().Set("Cache-Control", "no-store")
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
	progress, err := repo.GetShipmentProgress(ctx, supplierID, shipmentID)
	if errors.Is(err, sql.ErrNoRows) {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "مرسوله پیدا نشد."})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, progress)
}

func handleSupplierSubmitShipping(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	orderID string,
	shipmentRepo *repository.SupplierShipmentRepository,
	orderRepo *repository.OrderRepository,
	supplierRepo *repository.SupplierRepository,
	tapinRepo *repository.TapinRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	var req struct {
		Carrier        string `json:"carrier"`
		TrackingNumber string `json:"trackingNumber"`
		ShippingDate   string `json:"shippingDate,omitempty"`
		// Ship-with-Tapin (gaps 1-3): when ViaTapin is true the
		// carrier/tracking pair is produced by Tapin registration
		// (submitShippingViaTapin) and the manual fields are ignored.
		ShipmentID   string `json:"shipmentId,omitempty"`
		ViaTapin     bool   `json:"viaTapin,omitempty"`
		TapinService string `json:"tapinService,omitempty"`
		TapinBoxID   string `json:"tapinBoxId,omitempty"`
	}

	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	// Scope comes from the middleware-resolved supplierIDKey (ownership-checked
	// by RequireSupplierAccess), NOT the legacy claims.Role string: an account
	// created as a customer that later becomes a supplier owner keeps
	// role='customer' forever, so Role branching 403s it here. Admins have no
	// supplierIDKey by design and scope via ?supplierId= instead.
	supplierID, _ := ctx.Value(supplierIDKey).(string)
	if supplierID == "" {
		if claims.HasCapability("admin") {
			supplierID = r.URL.Query().Get("supplierId")
		}
		if supplierID == "" {
			http.Error(w, `{"error":"Supplier scope required"}`, http.StatusForbidden)
			return
		}
	}

	if req.ViaTapin {
		service := strings.TrimSpace(req.TapinService)
		if service == "" {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{
				"code":  "tapin_service_required",
				"error": "سرویس ارسال تاپین را مشخص کنید؛ پست یا تیپاکس را انتخاب کنید.",
			})
			return
		}
		outcome := submitPickupViaTapin(ctx, supplierID, orderID, req.ShipmentID, service, req.TapinBoxID, claims.UserID, shipmentRepo, orderRepo, tapinRepo, true)
		if outcome.Status == http.StatusServiceUnavailable && outcome.Body["retryable"] == true {
			w.Header().Set("Retry-After", "1")
		}
		w.WriteHeader(outcome.Status)
		json.NewEncoder(w).Encode(outcome.Body)
		return
	}

	req.Carrier = strings.TrimSpace(req.Carrier)
	req.TrackingNumber = strings.TrimSpace(req.TrackingNumber)
	if req.Carrier == "" || req.TrackingNumber == "" || len([]rune(req.Carrier)) > 100 || len([]rune(req.TrackingNumber)) > 255 || strings.HasPrefix(strings.ToUpper(req.TrackingNumber), "TRK-POST-") {
		http.Error(w, `{"error":"نام شرکت ارسال و کد رهگیری معتبر را وارد کن."}`, http.StatusBadRequest)
		return
	}
	parcelID := orderID
	if req.ShipmentID != "" {
		parcel, err := shipmentRepo.GetShipmentProgress(ctx, supplierID, req.ShipmentID)
		if err != nil || parcel.OrderID != orderID {
			http.Error(w, `{"error":"shipment_not_found"}`, http.StatusNotFound)
			return
		}
		parcelID = req.ShipmentID
	}
	if err := shipmentRepo.PrepareShipping(ctx, supplierID, parcelID, req.Carrier, req.TrackingNumber, claims.UserID, nil); err != nil {
		if errors.Is(err, repository.ErrShipmentTapinRegistrationPending) {
			t01WriteJSON(w, http.StatusConflict, tapinRegistrationUnresolved(http.StatusConflict).Body)
			return
		}
		if errors.Is(err, repository.ErrTrackingNumberInUse) {
			http.Error(w, `{"error":"کد رهگیری قبلاً برای مرسولهٔ دیگری ثبت شده است"}`, http.StatusConflict)
			return
		}
		if repository.IsMissingShipment(err) {
			http.NotFound(w, r)
			return
		}
		if errors.Is(err, repository.ErrShipmentState) {
			http.Error(w, `{"error":"پیش از ثبت کد رهگیری، موجودی سفارش را تأیید کن و وضعیت بسته‌بندی را بررسی کن."}`, http.StatusConflict)
			return
		}
		writeInternalError(w, err)
		return
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":        true,
		"message":        "اطلاعات ارسال با موفقیت ثبت شد",
		"carrier":        req.Carrier,
		"trackingNumber": req.TrackingNumber,
		"status":         "ready",
	})
}

// handleGetSupplierWarehouseOrders handles GET /api/v1/supplier/warehouse-orders
// Read-only visibility: paid orders fulfilled from the central warehouse
// that contain the caller's products. The supplier takes no action on
// these; the response carries only the caller's own items at wholesale
// cost plus the destination province/city.
func handleGetSupplierWarehouseOrders(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	shipmentRepo *repository.SupplierShipmentRepository,
	supplierRepo *repository.SupplierRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	// Scope comes from the middleware-resolved supplierIDKey (ownership-checked
	// by RequireSupplierAccess), NOT the legacy claims.Role string: an account
	// created as a customer that later becomes a supplier owner keeps
	// role='customer' forever, so Role branching 403s it here. Admins have no
	// supplierIDKey by design and scope via ?supplierId= instead.
	supplierID, _ := ctx.Value(supplierIDKey).(string)
	if supplierID == "" {
		if claims.HasCapability("admin") {
			supplierID = r.URL.Query().Get("supplierId")
		}
		if supplierID == "" {
			http.Error(w, `{"error":"Supplier scope required"}`, http.StatusForbidden)
			return
		}
	}

	page := 1
	if v, err := strconv.Atoi(r.URL.Query().Get("page")); err == nil && v > 0 {
		page = v
	}
	pageSize := 20
	if v, err := strconv.Atoi(r.URL.Query().Get("pageSize")); err == nil && v > 0 {
		pageSize = v
	}
	if pageSize > 100 {
		pageSize = 100
	}
	if page-1 > int(^uint(0)>>1)/pageSize {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "شمارهٔ صفحه معتبر نیست."})
		return
	}

	orders, total, err := shipmentRepo.GetSupplierWarehouseOrders(ctx, supplierID, pageSize, (page-1)*pageSize, r.URL.Query().Get("work"))
	if err != nil {
		writeInternalError(w, err)
		return
	}

	type WarehouseOrderView struct {
		OrderID        string                                  `json:"orderId"`
		OrderNumber    string                                  `json:"orderNumber"`
		Status         string                                  `json:"status"`
		Province       string                                  `json:"province"`
		City           string                                  `json:"city"`
		CreatedAt      string                                  `json:"createdAt"`
		Items          []repository.SupplierWarehouseOrderItem `json:"items"`
		ItemsTotal     int64                                   `json:"itemsTotal"`
		TrackingNumber string                                  `json:"trackingNumber,omitempty"`
	}

	views := make([]WarehouseOrderView, 0, len(orders))
	for _, o := range orders {
		views = append(views, WarehouseOrderView{
			OrderID:        o.OrderID,
			OrderNumber:    o.OrderNumber,
			Status:         o.Status,
			Province:       o.Province,
			City:           o.City,
			CreatedAt:      o.CreatedAt.Format("2006/01/02 15:04"),
			Items:          o.Items,
			ItemsTotal:     o.ItemsTotal,
			TrackingNumber: o.TrackingNumber,
		})
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":  true,
		"orders":   views,
		"total":    total,
		"page":     page,
		"pageSize": pageSize,
	})
}

// handleSupplierAcceptOrder handles POST /api/v1/supplier/orders/:orderId/accept
func handleSupplierAcceptOrder(
	w http.ResponseWriter,
	r *http.Request,
	ctx context.Context,
	orderID string,
	shipmentRepo *repository.SupplierShipmentRepository,
) {
	w.Header().Set("Content-Type", "application/json")
	claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}

	// Scope comes from the middleware-resolved supplierIDKey (ownership-checked
	// by RequireSupplierAccess), NOT the legacy claims.Role string: an account
	// created as a customer that later becomes a supplier owner keeps
	// role='customer' forever, so Role branching 403s it here. Admins have no
	// supplierIDKey by design and scope via ?supplierId= instead.
	supplierID, _ := ctx.Value(supplierIDKey).(string)
	if supplierID == "" {
		if claims.HasCapability("admin") {
			supplierID = r.URL.Query().Get("supplierId")
		}
		if supplierID == "" {
			http.Error(w, `{"error":"Supplier scope required"}`, http.StatusForbidden)
			return
		}
	}

	next := "processing"
	var err error
	switch {
	case strings.HasSuffix(r.URL.Path, "/shortage"):
		next = "stock_issue"
		err = shipmentRepo.ReportShipmentShortage(ctx, supplierID, orderID, claims.UserID)
	case strings.HasSuffix(r.URL.Path, "/handover"):
		next = "shipped"
		err = shipmentRepo.ConfirmHandover(ctx, supplierID, orderID, claims.UserID)
	default:
		err = shipmentRepo.AcceptShipment(ctx, supplierID, orderID, claims.UserID)
	}
	if err != nil {
		if repository.IsMissingShipment(err) {
			http.NotFound(w, r)
			return
		}
		if errors.Is(err, repository.ErrShipmentNotPending) {
			http.Error(w, `{"error":"این سفارش دیگر در وضعیت انتظار نیست؛ قبلاً قبول شده یا ارسال شده است."}`, http.StatusConflict)
			return
		}
		if errors.Is(err, repository.ErrShipmentState) {
			http.Error(w, `{"error":"این اقدام با وضعیت فعلی سفارش امکان‌پذیر نیست. صف را دوباره بررسی کنید."}`, http.StatusConflict)
			return
		}
		writeInternalError(w, err)
		return
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"status":  next,
	})
}
