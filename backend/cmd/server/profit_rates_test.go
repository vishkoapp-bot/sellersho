package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
)

func TestProfitRatesSuperAdminCheckout(t *testing.T) {
	rp := checkoutHTTPFixture(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := rp.db.Exec(sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec("UPDATE platform_settings SET platform_pct=20,central_profit_pct=10,max_profit_margin=34,increase_locked=true,increase_cap_pct=17,central_store_markup_percent=15 WHERE id=1")
	exec("UPDATE products SET supplier_base_cost=100000 WHERE id='p-direct-both'")
	send := func(role, method, body string, want int) repository.ProfitRates {
		t.Helper()
		req := httptest.NewRequest(method, "/api/v1/admin/settings/pricing", strings.NewReader(body))
		if role != "" {
			req = req.WithContext(context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{Capabilities: []string{role}}))
		}
		rec := httptest.NewRecorder()
		handleAdminPricingSettings(rec, req, rp.pricingRepo)
		if rec.Code != want {
			t.Fatalf("%s %s got %d want %d", role, method, rec.Code, want)
		}
		var data struct {
			Settings repository.ProfitRates `json:"settings"`
		}
		if want == 200 {
			if err := json.Unmarshal(rec.Body.Bytes(), &data); err != nil {
				t.Fatal(err)
			}
		}
		return data.Settings
	}
	const super = "super_admin"
	const old = `{"platformPct":20,"centralProfitPct":10}`
	const next = `{"platformPct":25.5,"centralProfitPct":12}`
	change := func(from, to string) string { return `{"expected":` + from + `,"rates":` + to + `}` }
	for _, role := range []string{"", "admin", "finance_specialist", "dropshipper"} {
		for _, method := range []string{http.MethodPatch, http.MethodPut, http.MethodPost} {
			send(role, method, change(old, next), 403)
		}
	}
	for _, bad := range []string{
		`{}`, `{"platformPct":0}`, `{"centralProfitPct":0}`,
		`{"platformPct":null,"centralProfitPct":4}`,
		`{"platformPct":-1,"centralProfitPct":4}`,
		`{"platformPct":1000.01,"centralProfitPct":4}`,
		`{"platformPct":1.000000000000000001,"centralProfitPct":4}`,
		`{"platformPct":2,"centralProfitPct":100.01}`,
		`{"platformPct":2,"PlatformPct":8,"centralProfitPct":4}`,
	} {
		send(super, http.MethodPatch, change(old, bad), 400)
	}
	send(super, http.MethodPatch, change("null", next), 400)
	if got := send(super, http.MethodGet, "", 200); got != (repository.ProfitRates{PlatformPct: 20, CentralProfitPct: 10}) {
		t.Fatal(got)
	}
	create := func() string {
		t.Helper()
		items := `{"productId":"p-direct-both","quantity":2}`
		return gap13OrderID(t, gap13CreateOrder(t, rp, gap13OrderBody(items, gap13QuoteID(t, rp, items))))
	}
	check := func(id string, fee, unit, platform, seller int64) {
		t.Helper()
		var gotFee, gotUnit, gotPlatform, gotSeller, net int64
		err := rp.db.QueryRow(`SELECT i.platform_fee,i.final_unit_price,o.platform_profit,o.dropshipper_profit,o.payable_amount-o.shipping_cost
   FROM order_items i JOIN orders o ON o.id=i.order_id WHERE o.id=$1`, id).Scan(&gotFee, &gotUnit, &gotPlatform, &gotSeller, &net)
		if err != nil || gotFee != fee || gotUnit != unit || gotPlatform != platform || gotSeller != seller || net != unit*2 {
			t.Fatalf("fee %d price %d platform %d seller %d payable %d err %v", gotFee, gotUnit, gotPlatform, gotSeller, net, err)
		}
	}
	original := create()
	got := send(super, http.MethodPatch, change(old, next), 200)
	if got != (repository.ProfitRates{PlatformPct: 25.5, CentralProfitPct: 12}) {
		t.Fatal(got)
	}
	send(super, http.MethodPatch, change(old, old), 409)
	if send(super, http.MethodGet, "", 200) != got {
		t.Fatal("rates not persisted")
	}
	settings, err := rp.pricingRepo.GetPlatformPricingSettings(context.Background())
	if err != nil || settings.MaxProfitMargin != 34 || !settings.IncreaseLocked || settings.IncreaseCapPct != 17 || settings.CentralStoreMarkupPercent != 15 {
		t.Fatal("other settings changed", err)
	}
	check(original, 20000, 132000, 64000, 0)
	check(create(), 25500, 140600, 81200, 0)
	exec("UPDATE stores SET owner_type='dropshipper' WHERE id='store-central'")
	exec("INSERT INTO store_products(store_id,product_id) VALUES('store-central','p-direct-both') ON CONFLICT DO NOTHING")
	check(create(), 25500, 131800, 51000, 12600)
	zero := `{"platformPct":0,"centralProfitPct":0}`
	send(super, http.MethodPatch, change(next, zero), 200)
	check(create(), 0, 105000, 0, 10000)
	check(original, 20000, 132000, 64000, 0)
}
