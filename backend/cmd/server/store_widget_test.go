package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestStoreWidgetPersistenceAndOwnership(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	migration, err := os.ReadFile("../../migrations/000015_store_ad_widgets.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(string(migration)); err != nil {
		t.Fatal(err)
	}
	campaignMigration, err := os.ReadFile("../../migrations/000019_seller_campaigns.up.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(string(campaignMigration)); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	repo := repository.NewStoreRepository(db)
	owner := uuid.New().String()
	if _, err := db.Exec(`INSERT INTO users (id, mobile, full_name, role) VALUES ($1,$2,'Widget Test','seller')`, owner, owner[:15]); err != nil {
		t.Fatal(err)
	}
	store := domain.Store{ID: uuid.New().String(), Slug: "widget-" + uuid.New().String()[:8], Name: "Widget Test", OwnerType: "dropshipper", OwnerName: "Owner", OwnerUserID: &owner, ActivePlanID: "trial", ReferralCode: "WGT-" + uuid.New().String()[:8]}
	if err := repo.CreateStore(ctx, store); err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM users WHERE id=$1`, owner)
	defer db.Exec(`DELETE FROM stores WHERE id=$1`, store.ID)
	var productID string
	if err := db.QueryRow(`SELECT id FROM products WHERE is_active AND supplier_base_cost>0 ORDER BY id LIMIT 1`).Scan(&productID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO store_products(store_id, product_id, position) VALUES ($1,$2,0)`, store.ID, productID); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]interface{}{
		"title": "Widget title", "productIds": []string{productID}, "countdownHours": 24,
		"discounts": map[string]int{productID: 10},
	})
	for _, test := range []struct {
		userID string
		want   int
	}{{uuid.New().String(), http.StatusForbidden}, {owner, http.StatusOK}} {
		req := httptest.NewRequest(http.MethodPut, "/stores/"+store.Slug+"/ad-widget", bytes.NewReader(body))
		req = req.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: test.userID, Role: "seller"}))
		w := httptest.NewRecorder()
		handleSaveStoreWidget(w, req, repo, store.Slug)
		if w.Code != test.want {
			t.Fatalf("want %d got %d: %s", test.want, w.Code, w.Body.String())
		}
	}
	loaded, err := repo.GetStoreBySlug(ctx, store.Slug)
	if err != nil || loaded == nil {
		t.Fatalf("read persisted widget: %v", err)
	}
	if !bytes.Contains(loaded.SellerDealsWidgetConfig, []byte(productID)) {
		t.Fatal("saved product missing on reload")
	}
	owned, err := repo.GetStoresByOwner(ctx, owner)
	if err != nil || len(owned) != 1 || !bytes.Equal(owned[0].SellerDealsWidgetConfig, loaded.SellerDealsWidgetConfig) {
		t.Fatalf("owned store widget mismatch: %v", err)
	}
}

func TestStoreTimedWidgetFeedAndQuote(t *testing.T) {
	db := setupTestPostgresDB(t)
	ctx := context.Background()
	stores := repository.NewStoreRepository(db)
	catalog := repository.NewCatalogRepository(db)
	prices := repository.NewPricingRepository(db)
	owner := uuid.NewString()
	if _, err := db.Exec(`INSERT INTO users(id,mobile,full_name,role) VALUES($1,$2,'Widget Test','seller')`, owner, owner[:15]); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec(`DELETE FROM users WHERE id=$1`, owner) })
	store := domain.Store{ID: uuid.NewString(), Slug: "widget-" + owner[:8], Name: "Widget Test", OwnerType: "dropshipper", OwnerUserID: &owner, ProfitMarginPercent: 35, ActivePlanID: "trial", ReferralCode: "WGT-" + owner[:8]}
	if err := stores.CreateStore(ctx, store); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec(`DELETE FROM stores WHERE id=$1`, store.ID) })
	var first, promoted, inactive string
	if err := db.QueryRow(`SELECT min(id),max(id) FROM (SELECT id FROM products WHERE is_active AND supplier_base_cost>0 ORDER BY id LIMIT 2) p`).Scan(&first, &promoted); err != nil || first == promoted {
		t.Fatalf("test needs two priced products: %q %q %v", first, promoted, err)
	}
	inactive = "widget-inactive-" + owner[:8]
	if _, err := db.Exec(`INSERT INTO products(id,title,slug,category_slug,original_price,supplier_base_cost,platform_margin,is_active) SELECT $1,title,$1,category_slug,original_price,supplier_base_cost,platform_margin,FALSE FROM products WHERE id=$2`, inactive, promoted); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Exec(`DELETE FROM products WHERE id=$1`, inactive) })
	if _, err := db.Exec(`INSERT INTO store_products(store_id,product_id,position) VALUES ($1,$2,0),($1,$3,1),($1,$4,2)`, store.ID, first, promoted, inactive); err != nil {
		t.Fatal(err)
	}
	ctx = context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: owner, Role: "seller"})
	api := "/api/v1/products/?storefront=1&storeSlug=" + store.Slug
	list := func(suffix string) []ProductResponse {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, api+suffix, nil)
		w := httptest.NewRecorder()
		handleProductsList(w, r, r.Context(), catalog, stores, prices)
		var result ProductListPageResponse
		if err := json.Unmarshal(w.Body.Bytes(), &result); w.Code != http.StatusOK || err != nil {
			t.Fatalf("public list %d %s %v", w.Code, w.Body.String(), err)
		}
		return result.Items
	}
	if p := list("&limit=1"); len(p) != 1 || p[0].ID != first {
		t.Fatalf("promoted product must be beyond the first regular page: %+v", p)
	}
	quote := func() (result struct{ PayableAmount, SellerDiscount int64 }) {
		t.Helper()
		r := httptest.NewRequest(http.MethodPost, "/api/v1/stores/"+store.Slug+"/discount-quote", strings.NewReader(fmt.Sprintf(`{"items":[{"productId":%q,"quantity":1}]}`, promoted)))
		w := httptest.NewRecorder()
		handleDiscountQuote(w, r, catalog, stores, prices, store.Slug)
		if err := json.Unmarshal(w.Body.Bytes(), &result); w.Code != http.StatusOK || err != nil {
			t.Fatalf("quote %d %s %v", w.Code, w.Body.String(), err)
		}
		return
	}
	before := quote()
	save := func(product string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPut, "/api/v1/stores/"+store.Slug+"/ad-widget", strings.NewReader(fmt.Sprintf(`{"title":"Local offer","productIds":[%q],"countdownHours":2,"discounts":{%q:10}}`, product, product))).WithContext(ctx)
		w := httptest.NewRecorder()
		handleSaveStoreWidget(w, r, stores, store.Slug)
		return w
	}
	if w := save(inactive); w.Code != http.StatusBadRequest {
		t.Fatalf("inactive product accepted: %d %s", w.Code, w.Body.String())
	}
	w := save(promoted)
	var saved struct{ EndsAt time.Time }
	if err := json.Unmarshal(w.Body.Bytes(), &saved); w.Code != http.StatusOK || err != nil || time.Until(saved.EndsAt) < 119*time.Minute || time.Until(saved.EndsAt) > 2*time.Hour {
		t.Fatalf("schedule did not persist: %d %s %v", w.Code, w.Body.String(), err)
	}
	active := quote()
	if items := list("&widget=1&limit=1"); len(items) != 1 || items[0].ID != promoted || items[0].Price != active.PayableAmount || items[0].OriginalPrice != before.PayableAmount || active.PayableAmount >= before.PayableAmount || active.SellerDiscount != before.PayableAmount-active.PayableAmount {
		t.Fatalf("widget, compare-at and charge mismatch: cards=%+v quote=%+v regular=%+v", items, active, before)
	}
	if _, err := db.Exec(`UPDATE stores SET seller_deals_widget_config=jsonb_set(seller_deals_widget_config,'{endsAt}','"2000-01-01T00:00:00Z"') WHERE id=$1`, store.ID); err != nil {
		t.Fatal(err)
	}
	if items, after := list("&widget=1&limit=1"), quote(); len(items) != 0 || after != before {
		t.Fatalf("expired offer persisted: cards=%+v quote=%+v regular=%+v", items, after, before)
	}
}
