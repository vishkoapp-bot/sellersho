package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestLiveSupplierPricing(t *testing.T) {
	db := supplierFlowDB(t)
	f := supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	h := NewSupplierHandlers(repo, nil, false)
	h.pricingRepo = repository.NewPricingRepository(db)
	ctx := context.Background()
	exec := func(q string, args ...any) {
		t.Helper()
		if _, err := db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE products SET is_active=true WHERE id=$1", f.product)
	edit := func(path, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest("PUT", productPrefix+f.product+"/"+path, strings.NewReader(body))
		c := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
		w := httptest.NewRecorder()
		h.productEndpoint("")(w, req.WithContext(context.WithValue(c, supplierIDKey, f.supplier)))
		if w.Code != want {
			t.Fatalf("%s %d want %d: %s", path, w.Code, want, w.Body.String())
		}
		return w.Body.String()
	}
	check := func(cost, stock int, active bool) {
		t.Helper()
		var ok bool
		if err := db.QueryRow("SELECT supplier_base_cost=$2 AND stock=$3 AND is_active=$4 FROM products WHERE id=$1", f.product, cost, stock, active).Scan(&ok); err != nil || !ok {
			t.Fatal("product projection", cost, stock, active, err)
		}
	}
	price := func(cost, want int) string {
		t.Helper()
		var response struct {
			ID string `json:"requestId"`
		}
		body := edit("pricing", fmt.Sprintf(`{"new_supplier_base_cost":%d}`, cost), want)
		if json.Unmarshal([]byte(body), &response) != nil || (want == 202 && response.ID == "") {
			t.Fatal(body)
		}
		return response.ID
	}
	decide := func(id string, yes bool) {
		t.Helper()
		if _, err := h.pricingRepo.ReviewPriceIncrease(ctx, id, yes, f.user); err != nil {
			t.Fatal(err)
		}
		if _, err := h.pricingRepo.ReviewPriceIncrease(ctx, id, yes, f.user); err != repository.ErrPriceIncreaseNotPending {
			t.Fatal("replayed decision", err)
		}
		var notices int
		if err := db.QueryRow("SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>'price_request_id'=$2 AND payload->>'panel'='supplier'", f.user, id).Scan(&notices); err != nil || notices != 1 {
			t.Fatal("decision must notify the owner exactly once", notices, err)
		}
	}
	mixed := edit("revision", `{"edits":[{"operation":"pricing","changes":{"new_supplier_base_cost":1060}},{"operation":"stock","changes":{"new_stock":25,"expectedStock":20,"reason":"counted"}},{"operation":"availability","changes":{"isActive":false}},{"operation":"supply-option","changes":{"supply_option":"3day"}}]}`, 202)
	var receipt repository.SupplierEditReceipt
	if json.Unmarshal([]byte(mixed), &receipt) != nil || receipt.Status != "partial" || receipt.Applied != 3 || receipt.AmendmentID == "" {
		t.Fatal(mixed)
	}
	check(1060, 25, false)
	var count int
	if err := db.QueryRow(`SELECT jsonb_array_length(requested_data->'changes'->'edits') FROM pending_approvals WHERE id=$1`, receipt.AmendmentID).Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	edit("availability", `{"isActive":true}`, 200)
	price(1100, 200)
	check(1100, 25, true)
	pending := edit("revision", `{"edits":[{"operation":"pricing","changes":{"new_supplier_base_cost":1101}},{"operation":"availability","changes":{"isActive":false}}]}`, 202)
	var split repository.SupplierEditReceipt
	if json.Unmarshal([]byte(pending), &split) != nil || split.Status != "partial" || split.Applied != 1 || len(split.PendingPrices) != 1 || split.AmendmentID != "" {
		t.Fatal(pending)
	}
	check(1100, 25, false)
	edit("availability", `{"isActive":true}`, 200)
	id := split.PendingPrices[0]
	if price(1101, 202) != id {
		t.Fatal("duplicate")
	}
	check(1100, 25, true)
	decide(id, false)
	id = price(1120, 202)
	decide(id, true)
	check(1120, 25, true)
	price(1232, 200)
	price(800, 200)
	price(880, 200)
	id = price(881, 202)
	decide(id, false)
	exec("UPDATE supplier_price_events SET applied_at=now()-interval '31 days' WHERE product_id=$1", f.product)
	price(960, 200)
	exec("UPDATE supplier_price_events SET applied_at=now()-interval '31 days' WHERE product_id=$1", f.product)
	id = price(1057, 202)
	decide(id, false)
	check(960, 25, true)
	parent, child := uuid.NewString(), uuid.NewString()
	exec(`INSERT INTO categories(id,title,slug,icon_name) VALUES($1,'parent',$1,'box')`, parent)
	exec(`INSERT INTO categories(id,title,slug,icon_name,parent_id) VALUES($1,'child',$1,'box',$2)`, child, parent)
	exec("UPDATE products SET category_slug=$1 WHERE id=$2", child, f.product)
	rule := repository.PriceWindow{Scope: parent, Days: 5, Cap: 500}
	save := httptest.NewRequest("PUT", "/api/v1/admin/price-windows", strings.NewReader(fmt.Sprintf(`{"scope":"%s","days":5,"capBps":500}`, parent)))
	admin := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "super_admin"})
	w := httptest.NewRecorder()
	h.handlePriceWindows(w, save.WithContext(admin))
	if w.Code != 200 || !strings.Contains(w.Body.String(), parent) {
		t.Fatal("save window", w.Code, w.Body.String())
	}
	price(1008, 200)
	id = price(1009, 202)
	w = httptest.NewRecorder()
	h.handleSupplierPrices(w, httptest.NewRequest("GET", "/api/v1/admin/supplier-prices?status=pending&page=0&id="+id, nil).WithContext(admin))
	var focused struct {
		Items []struct {
			ID                 string
			Base, Days, CapBps int
		}
	}
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &focused) != nil || len(focused.Items) != 1 || focused.Items[0].ID != id || focused.Items[0].Base != 960 || focused.Items[0].Days != 5 || focused.Items[0].CapBps != 500 {
		t.Fatal("review link must resolve the exact inherited policy", w.Code, w.Body.String())
	}
	decide(id, false)
	rule.Scope = child
	rule.Cap = 1500
	if err := h.pricingRepo.SavePriceWindow(ctx, rule, false, f.user); err != nil {
		t.Fatal(err)
	}
	price(1104, 200)
	if err := h.pricingRepo.SavePriceWindow(ctx, rule, true, f.user); err != nil {
		t.Fatal(err)
	}
	id = price(1105, 202)
	decide(id, false)
	sku := uuid.NewString()
	exec(`INSERT INTO product_variants(id,product_id,variant_name,spnc,inventory_mode,is_default,is_active,supplier_base_cost) VALUES($1,$2,'Blue',$3,'tracked',true,true,1000)`, sku, f.product, "SKU-"+strings.ToUpper(sku[:8]))
	exec("UPDATE products SET schema_version=2,product_type='variable',attribute_schema='{}' WHERE id=$1", f.product)
	edit("revision", fmt.Sprintf(`{"edits":[{"operation":"variants/%s/model","changes":{"name":"Blue","active":false,"isDefault":true}},{"operation":"variants/%s/pricing","changes":{"supplierBaseCost":1050}},{"operation":"stock","changes":{"variantId":"%s","new_stock":4,"expectedStock":0,"reason":"test"}}]}`, sku, sku, sku), 200)
	var ok bool
	if err := db.QueryRow("SELECT NOT is_active AND stock=4 AND supplier_base_cost=1050 FROM product_variants WHERE id=$1", sku).Scan(&ok); err != nil || !ok {
		t.Fatal("variant stock and price", err)
	}
	for _, active := range []bool{true, false} {
		edit("variants/"+sku+"/model", fmt.Sprintf(`{"name":"Blue","active":%t,"isDefault":true}`, active), 200)
		if active {
			check(1104, 4, true)
		} else {
			check(1104, 0, true)
		}
	}
	edit("variants/"+sku+"/pricing", `{"clear":true}`, 202)
	if data, err := h.pricingRepo.PriceHistory(ctx, "pending", 0); err != nil || !strings.Contains(string(data), "Blue") {
		t.Fatal(err, string(data))
	}
	if data, err := h.pricingRepo.PriceWindows(ctx); err != nil || !strings.Contains(string(data), parent) {
		t.Fatal(err)
	}
	edit("revision", `{"edits":[{"operation":"pricing","changes":{"new_supplier_base_cost":900}},{"operation":"supply-option","changes":{"supply_option":"invalid"}}]}`, 409)
	check(1104, 0, true)
	if err := h.pricingRepo.SavePriceWindow(ctx, repository.PriceWindow{Scope: parent, Days: 0, Cap: 500}, false, f.user); err != repository.ErrPriceWindow {
		t.Fatal("accepted invalid days", err)
	}
	if err := h.pricingRepo.SavePriceWindow(ctx, repository.PriceWindow{Scope: parent, Days: 3, Cap: -1}, false, f.user); err != repository.ErrPriceWindow {
		t.Fatal("accepted negative percentage", err)
	}
	// The first request wins the lock. Retrying the same raise from another
	// device must return that exact pending id and never a second approval.
	results := make(chan *httptest.ResponseRecorder, 2)
	for i := 0; i < 2; i++ {
		go func() {
			req := httptest.NewRequest("PUT", productPrefix+f.product+"/pricing", strings.NewReader(`{"new_supplier_base_cost":1400}`))
			c := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
			w := httptest.NewRecorder()
			h.productEndpoint("")(w, req.WithContext(context.WithValue(c, supplierIDKey, f.supplier)))
			results <- w
		}()
	}
	prior := ""
	for i := 0; i < 2; i++ {
		w := <-results
		var response struct {
			ID string `json:"requestId"`
		}
		if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &response) != nil || response.ID == "" || prior != "" && prior != response.ID {
			t.Fatal("duplicate price request", w.Code, w.Body.String())
		}
		prior = response.ID
	}
	if err := db.QueryRow("SELECT count(*) FROM supplier_price_increases WHERE product_id=$1 AND variant_id IS NULL AND status='pending'", f.product).Scan(&count); err != nil || count != 1 {
		t.Fatal(count, err)
	}
	price(900, 200)
	if _, err := h.pricingRepo.ReviewPriceIncrease(ctx, prior, true, f.user); err != repository.ErrPriceIncreaseStaleCost {
		t.Fatal("stale approval", err)
	}
	check(900, 0, true)
}
