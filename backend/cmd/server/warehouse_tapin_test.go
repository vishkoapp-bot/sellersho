package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
)

func TestWarehouseTapinWritesAndOrigins(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	h, ctx := tapinTestHandler(t, rp)
	data := map[string]string{"name": "انبار دوم", "provinceName": "قم", "cityName": "قم", "address": "خیابان نمونه", "postalCode": "۳۷۱۱۱۱۱۱۱۱", "phone": "۰۹۱۲٠٠٠٠٠٠٠", "tapinShopId": "branch-two", "tapinToken": "jwt fixture-second"}
	call := func(id string, want int) repository.SupplierWarehouse {
		t.Helper()
		body, _ := json.Marshal(data)
		rec := httptest.NewRecorder()
		method := http.MethodPost
		if id != "" {
			method = http.MethodPut
		}
		req := httptest.NewRequest(method, "/api/v1/supplier/warehouses/"+id, strings.NewReader(string(body))).WithContext(ctx)
		if id == "" {
			h.HandleCreateSupplierWarehouse(rec, req)
		} else {
			h.HandleUpdateSupplierWarehouse(rec, req, id)
		}
		if strings.Contains(rec.Body.String(), "fixture-second") || strings.Contains(rec.Body.String(), "tapinToken") {
			t.Fatal("exposed credential")
		}
		if rec.Code != want {
			t.Fatalf("save status=%d want %d", rec.Code, want)
		}
		var row repository.SupplierWarehouse
		if want < 300 {
			if json.Unmarshal(rec.Body.Bytes(), &row) != nil || !row.TapinConnected || row.ID == "" || row.Phone != "09120000000" || row.PostalCode != "3711111111" {
				t.Fatal("invalid saved warehouse response")
			}
		}
		return row
	}
	for key, old := range data {
		data[key] = " "
		call("", 400)
		data[key] = old
	}
	data["cityName"] = "ری"
	call("", 400)
	data["cityName"] = "قم"
	data["phone"] = "0901"
	call("", 400)
	data["phone"] = "۰۹۱۲٠٠٠٠٠٠٠"
	data["postalCode"] = "12345"
	call("", 400)
	data["postalCode"] = "۳۷۱۱۱۱۱۱۱۱"
	mock.setMode("/options/", "332")
	call("", 400)
	mock.setMode("/options/", "")
	w := call("", 201)
	var stored string
	if err := rp.db.QueryRow(`SELECT tapin_token_encrypted FROM supplier_warehouses WHERE id=$1`, w.ID).Scan(&stored); err != nil || !strings.HasPrefix(stored, tapin.TokenCipherPrefix) || strings.Contains(stored, "fixture-second") {
		t.Fatal("token was not encrypted")
	}
	data["tapinToken"] = ""
	data["name"] = "انبار ویرایش"
	call(w.ID, 200)
	data["tapinShopId"] = "changed"
	call(w.ID, 400)
	data["tapinShopId"] = "branch-two"
	data["cityName"] = "تهران"
	data["provinceName"] = "تهران"
	call(w.ID, 400)
	data["tapinToken"] = "jwt fixture-second"
	call("swh-plain", 404)
	list, err := rp.supplierRepo.ListSupplierWarehouses(ctx, "sup-tapin")
	if err != nil || len(list) != 2 {
		t.Fatal("list after warehouse edit", err)
	}
	for _, item := range list {
		if item.ID == w.ID && (item.Name != "انبار ویرایش" || !item.TapinConnected || item.TapinToken != "" || item.TapinShopID != "branch-two") {
			t.Fatal("invalid warehouse projection")
		}
	}
	if creds, _, err := rp.tapinRepo.WarehouseTapin(ctx, "sup-plain", w.ID, true); err != nil || creds.Connected() {
		t.Fatal("cross supplier access")
	}
	// Same supplier and product, two actual pickup points, different provider shops.
	lines := []shippingQuoteLine{}
	for _, id := range []string{"swh-tapin", w.ID} {
		lines = append(lines, shippingQuoteLine{ProductID: "p-tapin", SupplierID: "sup-tapin", SupplierWarehouseID: id, Fulfillment: "supplier_direct", Quantity: 1, WeightG: 500, LengthMM: 100, WidthMM: 100, HeightMM: 100, UnitPriceToman: 100000})
	}
	dest := shippingQuoteDestination{Province: "قم", City: "قم"}
	quote := computeShippingQuote(lines, shippingRates{}, quoteDestinationKey(dest))
	if err := priceTapinQuoteLegs(ctx, rp.tapinRepo, &quote, lines, dest); err != nil {
		t.Fatal(err)
	}
	calls := mock.calls("/check-price/")
	if len(calls) != 2 {
		t.Fatal("missing independent inquiries")
	}
	for _, req := range calls {
		if (req["shop_id"] == "branch-two") != (req["service_type"] == float64(7)) {
			t.Fatal("origin shop/city mismatch")
		}
	}
	tapinSeedOrder(t, rp, "order-second", "p-tapin", 1, 2000000)
	if _, err := rp.db.Exec(`UPDATE order_item_origins SET supplier_warehouse_id=$1 WHERE order_id='order-second'`, w.ID); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodGet, "/api/v1/supplier/tapin/settings?orderId=order-second", nil).WithContext(ctx)
	creds, err := h.shippingCredentials(r, "sup-tapin")
	if err != nil || creds.ShopID != "branch-two" {
		t.Fatal("order does not use the persisted pickup")
	}
	out := submitShippingViaTapin(ctx, "sup-tapin", "order-second", "tipax", "", "actor", rp.shipmentRepo, rp.orderRepo, rp.tapinRepo)
	registrations := mock.calls("/register/")
	if out.Status != 200 || len(registrations) != 1 || registrations[0]["shop_id"] != "branch-two" {
		t.Fatalf("wrong dispatch origin, status %d", out.Status)
	}
	if _, err := rp.db.Exec(`UPDATE supplier_warehouses SET is_active=false WHERE id=$1`, w.ID); err != nil {
		t.Fatal(err)
	}
	if priceTapinQuoteLegs(ctx, rp.tapinRepo, &quote, lines, dest) == nil {
		t.Fatal("inactive warehouse used cached tariff")
	}
}

func TestWarehouseTapinMigrationGuard(t *testing.T) {
	rp := tapinTestSetup(t)
	down, err := os.ReadFile("../../migrations/202612300001_supplier_warehouse_tapin.down.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec(string(down)); err == nil {
		t.Fatal("rollback lost credentials")
	}
	if _, err = rp.db.Exec("UPDATE supplier_warehouses SET tapin_shop_id=NULL, tapin_token_encrypted=NULL"); err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec(string(down)); err != nil {
		t.Fatal(err)
	}
	up, err := os.ReadFile("../../migrations/202612300001_supplier_warehouse_tapin.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec(string(up)); err != nil {
		t.Fatal(err)
	}
	creds, _, err := rp.tapinRepo.WarehouseTapin(context.Background(), "sup-tapin", "swh-tapin", true)
	if err != nil || creds.Connected() {
		t.Fatal("legacy supplier credentials must not be inherited")
	}
}

func TestWarehouseBoxFitsEveryUnit(t *testing.T) {
	line := shippingQuoteLine{WeightG: 100, LengthMM: 100, WidthMM: 100, HeightMM: 100, Quantity: 2}
	boxes := []tapin.Box{{ID: "small", LengthCm: 10, WidthCm: 10, HeightCm: 10, IsActive: true}, {ID: "large", LengthCm: 20, WidthCm: 10, HeightCm: 10, IsActive: true}}
	if box, err := warehouseBox([]shippingQuoteLine{line}, boxes, 6000); err != nil || box.ID != "large" {
		t.Fatal("quantity ignored")
	}
	line.Quantity = 3
	if _, err := warehouseBox([]shippingQuoteLine{line}, boxes, 6000); err == nil {
		t.Fatal("oversize accepted")
	}
	line.LengthMM = 0
	if _, err := warehouseBox([]shippingQuoteLine{line}, boxes, 6000); err == nil {
		t.Fatal("missing measurement accepted")
	}
}

func capacityWarehouseTapin(t *testing.T, db *sql.DB) *tapin.TokenCipher {
	t.Helper()
	newTapinMock(t)
	cipher, err := tapin.NewTokenCipher("capacity-warehouse-fixture")
	if err != nil {
		t.Fatal(err)
	}
	secret, err := cipher.EncryptToken("jwt fixture-post-token")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`UPDATE supplier_warehouses SET tapin_province_id=1,tapin_city_id=1,tapin_shop_id=id,tapin_token_encrypted=$1 WHERE id='cap-swh-2'`, secret); err != nil {
		t.Fatal(err)
	}
	if _, err = db.Exec(`UPDATE products SET weight_grams=500,length_mm=100,width_mm=100,height_mm=100 WHERE id='cap-product-1';
 INSERT INTO tapin_geo_snapshots(kind,payload) VALUES('tree','[{"code":1,"title":"Tehran","cities":[{"code":1,"title":"Tehran"}]}]') ON CONFLICT(kind) DO UPDATE SET payload=excluded.payload;
 INSERT INTO tapin_boxes(id,title,length_cm,width_cm,height_cm,sort) VALUES('4','test',30,20,20,0) ON CONFLICT(id) DO NOTHING`); err != nil {
		t.Fatal(err)
	}
	configureCentralPickup(t, db, cipher)
	return cipher
}

func configureCentralPickup(t *testing.T, db *sql.DB, cipher *tapin.TokenCipher) {
	t.Helper()
	t.Setenv("TAPIN_PLATFORM_SHOP_ID", "")
	t.Setenv("TAPIN_PLATFORM_TOKEN", "")
	if err := repository.NewTapinRepository(db).WithTokenCipher(cipher).SavePlatformTapin(context.Background(), "central-fixture", "jwt fixture-central"); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE warehouses SET tapin_province_id=1,tapin_city_id=1;
       UPDATE products SET length_mm=100,width_mm=100,height_mm=100 WHERE id='p-central'`); err != nil {
		t.Fatal(err)
	}
}
