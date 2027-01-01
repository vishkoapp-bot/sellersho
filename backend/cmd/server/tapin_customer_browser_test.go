package main

import (
	"context"
	"crypto/rand"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
)

// Run with TEAM04_TEST_DATABASE_URL pointing to a disposable, migrated database,
// TAPIN_BROWSER_TEST=1, and a local Chrome. No live payment or carrier access.
func TestTapinCustomerBrowser(t *testing.T) {
	if os.Getenv("TAPIN_BROWSER_TEST") != "1" {
		t.Skip("opt-in Chrome test")
	}
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	mock.setMode("/check-price/", "30129")
	const sku = "33333333-3333-3333-3333-333333333333"
	_, err := rp.db.Exec(`
 UPDATE products SET title='رژ لب جامد این لی مدل Rebel Red شماره ۳۱۰', stock=111, original_price=752400,supplier_base_cost=684000,product_type='simple',weight_grams=35,length_mm=30,width_mm=30,height_mm=80,origin_supplier_warehouse_id='swh-tapin',fulfillment_method='warehouse' WHERE id='p-tapin';
 UPDATE product_variants SET inventory_mode='tracked',stock=111,weight_grams=NULL,length_mm=NULL,width_mm=NULL,height_mm=NULL WHERE product_id='p-tapin';
 UPDATE inventory_balances SET quantity=111,variant_id='` + sku + `' WHERE product_id='p-tapin' AND supplier_warehouse_id='swh-tapin' AND variant_id IS NULL;
 UPDATE supplier_warehouses SET name='انبار مرکزی قم',province_name='قم',city_name='قم',tapin_province_id=26,tapin_city_id=170 WHERE id='swh-tapin';
 INSERT INTO users(id,mobile,full_name) VALUES('11111111-1111-1111-1111-111111111152','09120000052','supplier fixture') ON CONFLICT(id) DO NOTHING;
 UPDATE suppliers SET owner_user_id='11111111-1111-1111-1111-111111111152' WHERE id='sup-tapin';
 UPDATE supplier_shipping_methods SET owner_user_id='11111111-1111-1111-1111-111111111152',status=CASE WHEN method='warehouse' THEN 'requested' ELSE 'enabled' END WHERE owner_user_id='owner-tapin';
 UPDATE tapin_geo_snapshots SET payload='[{"code":1,"title":"تهران","cities":[{"code":1813,"title":"ري"},{"code":2,"title":"حسن آباد-تهران"}]}]' WHERE kind='tree';
 INSERT INTO user_addresses (user_id,label,receiver_full_name,receiver_phone,province_name,city_name,postal_code,address_detail)
 VALUES ('` + gap13UserID + `','نشانی معتبر','مشتری آزمایشی','09120000000','تهران','ری','1811111111','خیابان آزمایشی، پلاک ۱'),
 ('` + gap13UserID + `','نشانی قدیمی','مشتری آزمایشی','09120000000','invalid','unknown','1811111111','خیابان آزمایشی، پلاک ۲')`)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		_, e := rp.db.Exec(`DELETE FROM user_addresses WHERE user_id=$1 AND receiver_full_name='مشتری آزمایشی' AND address_detail IN ('خیابان آزمایشی، پلاک ۱','خیابان آزمایشی، پلاک ۲');`, gap13UserID)
		if e != nil {
			t.Error(e)
		}
		if _, e = rp.db.Exec(`DELETE FROM inventory_balances WHERE product_id='p-tapin' AND variant_id='` + sku + `'`); e != nil {
			t.Error(e)
		}
	})
	key := make([]byte, 32)
	if _, err = rand.Read(key); err != nil {
		t.Fatal(err)
	}
	jwt := auth.NewJWTService(fmt.Sprintf("%x", key))
	token, err := jwt.GenerateTokenWithCapabilities(gap13UserID, "09120000000", "مشتری آزمایشی", "customer", []string{"customer"}, 5*time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	customer := RequireRoles(jwt, "customer")
	mux.HandleFunc("/api/v1/geo/provinces", customer(func(w http.ResponseWriter, r *http.Request) { handleT01GeoProvinces(w, r, rp.db) }))
	mux.HandleFunc("/api/v1/geo/cities", customer(func(w http.ResponseWriter, r *http.Request) { handleT01GeoCities(w, r, rp.db) }))
	mux.HandleFunc("/api/v1/customer/addresses", customer(func(w http.ResponseWriter, r *http.Request) { handleT01Addresses(w, r, rp.db) }))
	mux.HandleFunc("/api/v1/shipping/quote", customer(func(w http.ResponseWriter, r *http.Request) {
		handleShippingQuote(w, r, r.Context(), rp.catalogRepo, rp.supplierRepo, rp.db)
	}))
	mux.HandleFunc("/api/v1/orders", customer(func(w http.ResponseWriter, r *http.Request) {
		handleCreateOrder(w, r, r.Context(), rp.orderRepo, rp.catalogRepo, rp.storeRepo, rp.shipmentRepo, rp.pricingRepo, rp.supplierRepo, rp.db)
	}))
	server := httptest.NewServer(mux)
	defer server.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 110*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "node", "--import", "tsx", "--test", "scripts/fixtures/catalog/tapin-checkout.browser.ts")
	cmd.Dir = "../../.."
	cmd.Env = append(os.Environ(), "CHECKOUT_FIXTURE_ORIGIN="+server.URL, "CHECKOUT_FIXTURE_AUTH="+token)
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("%v: %s", err, strings.ReplaceAll(string(out), token, "[redacted]"))
	} else {
		t.Log(string(out))
	}
	var saved, orders int
	if err := rp.db.QueryRow(`SELECT count(*) FROM user_addresses WHERE user_id=$1 AND city_name='حسن آباد-تهران' AND address_detail='خیابان آزمایشی، پلاک ۲'`, gap13UserID).Scan(&saved); err != nil || saved != 1 {
		t.Fatalf("manual address saved %d times: %v", saved, err)
	}
	if err := rp.db.QueryRow(`SELECT count(*) FROM orders WHERE customer_user_id=$1`, gap13UserID).Scan(&orders); err != nil || orders != 2 {
		t.Fatalf("orders=%d: %v", orders, err)
	}
	for i, city := range []string{"ری", "حسن آباد-تهران"} {
		var order string
		err = rp.db.QueryRow(`SELECT o.id FROM orders o JOIN supplier_shipments s ON s.order_id=o.id JOIN order_item_origins x ON x.order_id=o.id AND s.supplier_warehouse_id=x.supplier_warehouse_id
 WHERE o.customer_user_id=$1 AND o.customer_city=$2 AND o.fulfillment_method='supplier_direct' AND o.payable_amount=839463 AND o.shipping_cost=87063 AND s.shipping_fare=o.shipping_cost AND x.supplier_warehouse_id='swh-tapin'`, gap13UserID, city).Scan(&order)
		if err != nil {
			t.Fatal(city, err)
		}
		if rp.shipmentRepo.AcceptShipment(ctx, "sup-tapin", order, "actor-1") == nil {
			t.Fatal("unpaid shipment accepted")
		}
		unpaid := submitShippingViaTapin(ctx, "sup-tapin", order, "post", "", "actor-1", rp.shipmentRepo, rp.orderRepo, rp.tapinRepo)
		if unpaid.Status != 409 || len(mock.calls("/api/v2/public/order/post/register/")) != i {
			t.Fatal("unpaid order reached carrier")
		}
		// Fake payment confirmation in the local DB, never invoke a gateway.
		if err = rp.orderRepo.SetPaymentStatus(ctx, order, "paid"); err != nil {
			t.Fatal(err)
		}
		if err = rp.shipmentRepo.AcceptShipment(ctx, "sup-tapin", order, "actor-1"); err != nil {
			t.Fatal(err)
		}
		submit := func() int {
			req := httptest.NewRequest("POST", "/", strings.NewReader(`{"viaTapin":true,"tapinService":"post"}`))
			scope := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: "actor-1", Role: "supplier"})
			scope = context.WithValue(scope, supplierIDKey, "sup-tapin")
			rec := httptest.NewRecorder()
			handleSupplierSubmitShipping(rec, req.WithContext(scope), scope, order, rp.shipmentRepo, rp.orderRepo, rp.supplierRepo, rp.tapinRepo)
			return rec.Code
		}
		if status := submit(); status != 200 {
			t.Fatalf("register %s status=%d", city, status)
		}
		if submit() != 409 {
			t.Fatal("duplicate registration not blocked")
		}
		state, err := rp.tapinRepo.GetShipmentTapinState(ctx, "sup-tapin", order, "")
		if err != nil || state == nil || state.TrackingNumber == "" || state.TapinService != "post" {
			t.Fatal("registration not persisted", err)
		}
		calls := mock.calls("/api/v2/public/order/post/register/")
		if len(calls) != i+1 || calls[i]["package_weight"] != float64(15) || calls[i]["city_code"] != []float64{1813, 2}[i] {
			t.Fatalf("registration mismatch, count=%d", len(calls))
		}
		t.Log(city, "customer order, pickup, Post registration, tracking and repeat protection passed")
	}
}
