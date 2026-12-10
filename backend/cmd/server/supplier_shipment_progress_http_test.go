package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestSupplierShipmentProgressReportsOnlyScopedSavedDispatch(t *testing.T) {
	db := opsHTTPDB(t)
	suffix := uuid.NewString()[:12]
	supplier, order, shipment := "sup-"+suffix, "ord-"+suffix, "ship-"+suffix
	tracking := "SHIP-" + suffix
	for _, statement := range []struct {
		query string
		args  []any
	}{
		{`INSERT INTO suppliers(id,name) VALUES($1,'Shipment QA')`, []any{supplier}},
		{`INSERT INTO orders(id,order_number,store_id,store_name,customer_full_name,customer_phone,customer_province,customer_city,
			customer_address,customer_postal_code,tracking_code,payable_amount,total_amount,status,payment_status,fulfillment_method)
			VALUES($1,$1,(SELECT id FROM stores ORDER BY id LIMIT 1),'QA','Fixture','09000000000','QA','QA','QA','0000000000',
			$1,100000,100000,'processing','paid','supplier_direct')`, []any{order}},
		{`INSERT INTO supplier_shipments(id,order_id,supplier_id,shipping_address,customer_phone,customer_name,status,tapin_register_attempted_at)
			VALUES($1,$2,$3,'{}','09000000000','Fixture','processing',now())`, []any{shipment, order, supplier}},
	} {
		if _, err := db.Exec(statement.query, statement.args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM supplier_shipments WHERE id=$1`, shipment)
		_, _ = db.Exec(`DELETE FROM orders WHERE id=$1`, order)
		_, _ = db.Exec(`DELETE FROM suppliers WHERE id=$1`, supplier)
	})
	repo := repository.NewSupplierShipmentRepository(db)
	read := func(scope context.Context, want int) map[string]string {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/v1/supplier/shipments/"+shipment+"/status", nil).WithContext(scope)
		w := httptest.NewRecorder()
		handleSupplierShipmentProgress(w, r, scope, shipment, repo)
		if w.Code != want {
			t.Fatalf("shipment status HTTP %d, want %d: %s", w.Code, want, w.Body.String())
		}
		var result map[string]string
		if want == http.StatusOK {
			if w.Header().Get("Cache-Control") != "no-store" || strings.Contains(w.Body.String(), "09000000000") {
				t.Fatal("shipment progress response was cacheable or exposed contact data")
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
	ctx := gap14Ctx(supplier, "customer")
	read(gap14Ctx("other-"+supplier, "customer"), http.StatusNotFound)
	read(gap14Ctx("", "customer"), http.StatusForbidden)
	read(context.Background(), http.StatusUnauthorized)
	if state := read(ctx, http.StatusOK); state["status"] != "processing" || state["tapin"] != "unresolved" || state["trackingNumber"] != "" {
		t.Fatalf("incorrect unresolved registration state: %v", state)
	}
	page, err := repo.GetSupplierOrderWorkPage(ctx, supplier, "packing", "", "", repository.ListPageOptions{})
	if err != nil || len(page.Items) != 1 || page.Items[0].TapinRegistrationState != "unresolved" {
		t.Fatalf("packing list did not retain the unresolved registration after reload: %+v, %v", page.Items, err)
	}
	if err := repo.PrepareShipping(ctx, supplier, shipment, "Post", tracking, "qa", nil); !errors.Is(err, repository.ErrShipmentTapinRegistrationPending) {
		t.Fatalf("manual registration replaced unresolved Tapin state: %v", err)
	}
	registration := repository.TapinRegistration{Service: "tipax", BoxID: "4", Status: 1}
	if err := repo.PrepareShipping(ctx, supplier, shipment, "tapin-tipax", tracking, "qa", &registration); err != nil {
		t.Fatal(err)
	}
	if state := read(ctx, http.StatusOK); state["id"] != shipment || state["orderId"] != order || state["status"] != "ready" || state["tapin"] != "registered" || state["trackingNumber"] != tracking {
		t.Fatalf("saved registration was not recovered: %v", state)
	}
	for range 2 {
		if err := repo.ConfirmHandover(ctx, supplier, shipment, "qa"); err != nil {
			t.Fatal(err)
		}
	}
	if state := read(ctx, http.StatusOK); state["status"] != "shipped" || state["tapin"] != "registered" {
		t.Fatalf("saved handover was not recovered: %v", state)
	}
	var events int
	if err := db.QueryRow(`SELECT COUNT(*) FROM supplier_shipment_audit_logs WHERE shipment_id=$1 AND action='marked_shipped'`, shipment).Scan(&events); err != nil || events != 1 {
		t.Fatalf("repeated handover created %d audit events: %v", events, err)
	}
}
