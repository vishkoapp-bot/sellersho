package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestCustomerReturnQuoteAndShipmentHTTP(t *testing.T) {
	db, buyer, orderID, _ := fin003HTTPPaidOrder(t)
	supplier := supplierFlowSeed(t, db)
	orders := repository.NewOrderRepository(db)
	catalog := repository.NewCatalogRepository(db)
	buyerContext := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: buyer, Role: "customer"})
	adminContext := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: uuid.NewString(), Role: "admin"})
	first, second := uuid.NewString(), uuid.NewString()
	site := "return-site-" + uuid.NewString()
	if _, err := db.Exec(`INSERT INTO warehouses (id, name, tapin_province_id, tapin_city_id, province_name, city_name)
		VALUES ($1,$1,1,1,'تهران','تهران')`, site); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _, _ = db.Exec(`UPDATE warehouses SET is_active=false WHERE id=$1`, site) })
	var storeID string
	if err := db.QueryRow(`SELECT store_id FROM orders WHERE id=$1`, orderID).Scan(&storeID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE orders SET status='delivered_confirmed',confirmed_at=NOW(),return_window_ends_at=NOW()+INTERVAL '2 days' WHERE id=$1`, orderID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO order_items(id,order_id,product_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price)
		VALUES($1,$3,$4,3,1000,0,1000,2000), ($2,$3,$4,2,1000,0,1000,2000)`, first, second, orderID, supplier.product); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO order_item_origins(id,order_id,order_item_id,leg_index,origin_type,warehouse_id,origin_label,quantity,supplier_id)
		SELECT 'return-origin-' || id::text, order_id, id, 0, 'warehouse', $2, $2, quantity, $3
		FROM order_items WHERE order_id = $1`, orderID, site, supplier.supplier); err != nil {
		t.Fatal(err)
	}

	quote := func(body string, status int) int64 {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)).WithContext(buyerContext)
		handleOrderReturnQuote(w, req, buyerContext, orderID, orders, catalog, db)
		if w.Code != status {
			t.Fatalf("quote: HTTP %d: %s", w.Code, w.Body)
		}
		if status != http.StatusOK {
			return 0
		}
		var result struct {
			Groups []shippingQuoteLeg
		}
		if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || len(result.Groups) != 1 {
			t.Fatalf("quote legs: %v %s", err, w.Body)
		}
		return result.Groups[0].WeightGrams
	}
	one := quote(fmt.Sprintf(`{"items":[{"order_item_id":%q,"qty":1}]}`, first), http.StatusOK)
	all := quote(fmt.Sprintf(`{"items":[{"orderItemId":%q}]}`, first), http.StatusOK)
	if one <= 0 || all != 3*one {
		t.Fatalf("wrong selected quantity, weight for one=%d and three=%d", one, all)
	}
	quote(fmt.Sprintf(`{"items":[{"order_item_id":%q,"qty":4}]}`, first), http.StatusBadRequest)
	quote(fmt.Sprintf(`{"items":[{"orderItemId":%q},{"order_item_id":"unknown"}]}`, first), http.StatusNotFound)

	readReturn := func(t *testing.T, w *httptest.ResponseRecorder, status int) repository.CustomerReturn {
		t.Helper()
		var result struct{ Return repository.CustomerReturn }
		if w.Code != status || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Return.ID == "" {
			t.Fatalf("return response: HTTP %d: %s", w.Code, w.Body)
		}
		return result.Return
	}
	create := func(pathID, body string) repository.CustomerReturn {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)).WithContext(buyerContext)
		handleOrderReturn(w, req, buyerContext, pathID, orders)
		return readReturn(t, w, http.StatusCreated)
	}
	callAction := func(ctx context.Context, id, name, body string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)).WithContext(ctx)
		handleCustomerReturnAction(w, req, ctx, id, name, orders)
		return w
	}
	action := func(ctx context.Context, id, name, body string) repository.CustomerReturn {
		return readReturn(t, callAction(ctx, id, name, body), http.StatusOK)
	}
	a := create(orderID, fmt.Sprintf(`{"reason":"تست مرجوعی","items":[{"order_item_id":%q,"qty":1}]}`, first))
	if len(a.Items) != 1 || a.Items[0].OrderItemID != first || a.Items[0].Qty != 1 {
		t.Fatalf("wrong return line: %#v", a.Items)
	}
	if a.WarehouseID != site {
		t.Fatalf("return destination warehouse = %q, want %q", a.WarehouseID, site)
	}
	saveAddress := func(body string, status int) {
		t.Helper()
		w := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPatch, "/api/v1/admin/warehouses", strings.NewReader(body))
		handleT01AdminWarehouses(w, req, db)
		if w.Code != status {
			t.Fatalf("save address: HTTP %d: %s", w.Code, w.Body)
		}
	}
	saveAddress(fmt.Sprintf(`{"id":%q,"returnAddress":"نشانی نمونه","returnPostalCode":"abc"}`, site), http.StatusBadRequest)
	saveAddress(fmt.Sprintf(`{"id":%q,"returnAddress":"نشانی نمونه","returnPostalCode":"۱۲۳۴۵۶۷۸۹۰"}`, site), http.StatusOK)
	type accountPage struct {
		Returns    []repository.CustomerReturn
		NextCursor string
		Total      int
	}
	accountReturns := func(ctx context.Context, storeID string, query url.Values) accountPage {
		t.Helper()
		query.Set("storeId", storeID)
		req := httptest.NewRequest(http.MethodGet, "/api/v1/returns?"+query.Encode(), nil).WithContext(ctx)
		w := httptest.NewRecorder()
		handleListCustomerReturns(w, req, ctx, orders)
		var page accountPage
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &page) != nil {
			t.Fatalf("account returns: HTTP %d: %s", w.Code, w.Body)
		}
		return page
	}
	page := accountReturns(buyerContext, storeID, url.Values{})
	if len(page.Returns) != 1 || page.Returns[0].DestinationAddress != "" {
		t.Fatalf("requested return should not include shipping address: %#v", page)
	}
	action(adminContext, a.ID, "approve", "{}")
	page = accountReturns(buyerContext, storeID, url.Values{})
	if len(page.Returns) != 1 || page.Returns[0].OrderNumber != orderID ||
		page.Returns[0].DestinationAddress != "نشانی نمونه" || page.Returns[0].DestinationPostalCode != "1234567890" {
		t.Fatalf("approved return shipping address or order number missing: %#v", page)
	}
	if got := accountReturns(buyerContext, storeID+"-other", url.Values{}); len(got.Returns) != 0 {
		t.Fatalf("return visible in another store: %#v", got)
	}
	if got := accountReturns(adminContext, storeID, url.Values{"customerId": {buyer}}); len(got.Returns) != 0 {
		t.Fatalf("admin acting as customer should only see their own account returns: %#v", got)
	}
	shipped := action(buyerContext, a.ID, "ship", `{"tracking_number":"POST-۰۰۱","prepaid":true}`)
	if shipped.Status != "shipped" || shipped.TrackingNumber != "POST-001" || !shipped.Prepaid {
		t.Fatalf("shipment details missing: %#v", shipped)
	}

	b := create("", fmt.Sprintf(`{"orderId":%q,"reason":"تست بدون کد رهگیری","prepaid":true,"items":[{"orderItemId":%q,"qty":1}]}`, orderID, second))
	action(adminContext, b.ID, "approve", "{}")
	page = accountReturns(buyerContext, storeID, url.Values{"limit": {"1"}})
	if len(page.Returns) != 1 || page.Returns[0].ID != b.ID || page.NextCursor == "" {
		t.Fatalf("newest return or its cursor missing: %#v", page)
	}
	next := accountReturns(buyerContext, storeID, url.Values{"limit": {"1"}, "cursor": {page.NextCursor}})
	if len(next.Returns) != 1 || next.Returns[0].ID != a.ID || next.NextCursor != "" {
		t.Fatalf("older return missing or duplicated: %#v", next)
	}
	if got := accountReturns(buyerContext, storeID, url.Values{"summary": {"1"}, "limit": {"1"}}); got.Total != 2 {
		t.Fatalf("summary used the page size: %#v", got)
	}
	withoutTracking := action(buyerContext, b.ID, "ship", "")
	if withoutTracking.Status != "shipped" || withoutTracking.TrackingNumber != "" || !withoutTracking.Prepaid {
		t.Fatalf("shipment without tracking changed saved data: %#v", withoutTracking)
	}
	t.Run("retry shipment without changing saved evidence", func(t *testing.T) {
		same := readReturn(t, callAction(buyerContext, a.ID, "ship", `{"trackingNumber":"POST-001","prepaid":true}`), http.StatusOK)
		if same.Status != "shipped" || same.ShippedAt == nil || shipped.ShippedAt == nil || !same.ShippedAt.Equal(*shipped.ShippedAt) {
			t.Fatalf("shipment retry changed the recorded handoff: %#v", same)
		}
		conflicting := callAction(buyerContext, a.ID, "ship", `{"trackingNumber":"POST-002","prepaid":true}`)
		if conflicting.Code != http.StatusNotFound {
			t.Fatalf("shipment retry with different tracking accepted: HTTP %d: %s", conflicting.Code, conflicting.Body)
		}
		qc := fmt.Sprintf(`{"items":[{"returnItemId":%q,"qcStatus":"ok"}]}`, a.Items[0].ID)
		readReturn(t, callAction(adminContext, a.ID, "receive", qc), http.StatusOK)
		received := readReturn(t, callAction(buyerContext, a.ID, "ship", `{"trackingNumber":"POST-001","prepaid":true}`), http.StatusOK)
		if received.Status != "received" || received.TrackingNumber != shipped.TrackingNumber {
			t.Fatalf("shipment retry reverted the warehouse receipt: %#v", received)
		}
	})
	t.Run("retry cancellation without changing its timestamp", func(t *testing.T) {
		c := create(orderID, fmt.Sprintf(`{"reason":"تست لغو مرجوعی","items":[{"order_item_id":%q,"qty":1}]}`, first))
		cancelled := readReturn(t, callAction(buyerContext, c.ID, "cancel", ""), http.StatusOK)
		replayed := readReturn(t, callAction(buyerContext, c.ID, "cancel", ""), http.StatusOK)
		if replayed.Status != "cancelled" || !replayed.UpdatedAt.Equal(cancelled.UpdatedAt) {
			t.Fatalf("cancellation retry changed the recorded cancellation: %#v", replayed)
		}
	})
}

func TestAdminReturnReviewDetailsAndStateGate(t *testing.T) {
	db, buyer, orderID, _ := fin003HTTPPaidOrder(t)
	productID := supplierFlowSeed(t, db).product
	repo := repository.NewOrderRepository(db)
	ctx := context.Background()
	returnID, orderItemID := uuid.NewString(), uuid.NewString()
	if _, err := db.Exec(`INSERT INTO order_items(id,order_id,product_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price,product_title_snapshot,variant_name)
		VALUES($1,$2,$3,2,1000,0,1000,2000,'کفش آزمایشی','اندازه ۴۲')`, orderItemID, orderID, productID); err != nil {
		t.Fatal(err)
	}
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err = repository.LockOrderAccountsTx(ctx, tx, orderID); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(`SELECT set_config('sellersho.fin005_writer','v1',true)`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(`INSERT INTO customer_returns(id,order_id,customer_id,status,reason) VALUES($1,$2,$3,'requested','آسیب در بسته')`, returnID, orderID, buyer); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(`INSERT INTO return_items(return_id,order_item_id,qty) VALUES($1,$2,2)`, returnID, orderItemID); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	const path = "/api/v1/returns/"
	call := func(role, userID, action string, status int) repository.CustomerReturn {
		t.Helper()
		identity := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: userID, Role: role})
		w := httptest.NewRecorder()
		if action == "" {
			r := httptest.NewRequest(http.MethodGet, path+returnID, nil).WithContext(identity)
			handleGetCustomerReturn(w, r, identity, returnID, repo)
		} else {
			r := httptest.NewRequest(http.MethodPost, path+returnID+"/"+action, strings.NewReader(`{"adminNote":"مدارک بررسی شد"}`)).WithContext(identity)
			handleCustomerReturnAction(w, r, identity, returnID, action, repo)
		}
		if w.Code != status {
			t.Fatalf("%s %q returned HTTP %d: %s", role, action, w.Code, w.Body)
		}
		var result struct{ Return repository.CustomerReturn }
		if status == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result.Return
	}
	admin := uuid.NewString()
	detail := call("admin", admin, "", http.StatusOK)
	if detail.OrderNumber != orderID || len(detail.Items) != 1 || detail.Items[0].Title != "کفش آزمایشی" ||
		detail.Items[0].VariantName == nil || *detail.Items[0].VariantName != "اندازه ۴۲" {
		t.Fatalf("order and item labels missing: %#v", detail)
	}
	self := call("customer", buyer, "", http.StatusOK)
	if self.OrderNumber != "" || len(self.Items) != 1 || self.Items[0].Title != "" {
		t.Fatalf("admin labels appeared in the existing customer response: %#v", self)
	}
	call("customer", buyer, "approve", http.StatusForbidden)
	approved := call("admin", admin, "approve", http.StatusOK)
	if approved.Status != "approved" || approved.AdminNote != "مدارک بررسی شد" {
		t.Fatalf("approval was not recorded: %#v", approved)
	}
	call("admin", admin, "reject", http.StatusNotFound)
	if got := call("admin", admin, "", http.StatusOK); got.Status != "approved" {
		t.Fatalf("a stale decision changed the request: %#v", got)
	}
}
