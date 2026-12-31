package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestImportedStockApproval(t *testing.T) {
	db := supplierFlowDB(t)
	repo := repository.NewSupplierRepository(db)
	h := NewSupplierHandlers(repo, nil, false)
	h.pricingRepo = repository.NewPricingRepository(db)
	admin := repository.NewAdminRepository(db)
	var reviewer string
	if err := db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active) VALUES($1,'Reviewer','customer',true) ON CONFLICT(mobile) DO UPDATE SET is_active=true RETURNING id`, accesspolicy.SuperAdminMobiles()[0]).Scan(&reviewer); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO user_capabilities(user_id,capability,source_type) VALUES($1,'super_admin','test') ON CONFLICT(user_id,capability) DO UPDATE SET status='active'`, reviewer); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		name, method                   string
		synthetic, published, activate bool
	}{
		{"direct", "supplier_direct", true, true, true},
		{"resubmit", "supplier_direct", true, true, true},
		{"central", "warehouse", true, true, false},
		{"real model", "supplier_direct", false, true, false},
		{"paused product", "supplier_direct", true, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := supplierFlowSeed(t, db)
			sku := uuid.NewString()
			exec := func(query string, args ...any) {
				t.Helper()
				if _, err := db.Exec(query, args...); err != nil {
					t.Fatal(err)
				}
			}
			exec(`UPDATE inventory_balances SET quantity=0 WHERE product_id=$1`, f.product)
			exec(`UPDATE products SET is_active=$2,fulfillment_method=$3,schema_version=0,product_type='legacy' WHERE id=$1`, f.product, tc.published, tc.method)
			exec(`INSERT INTO product_variants(id,product_id,variant_name,spnc,is_default,inventory_mode,is_active,attributes)
				VALUES($1,$2,'پیش‌فرض',$3,true,'tracked',false,'{}')`, sku, f.product, "SKU-"+strings.ToUpper(sku[:8]))
			exec(`INSERT INTO product_external_sources(product_id,source,source_product_id,source_url,content_hash) VALUES($1,'joymarket',$1,'https://example.invalid',repeat('0',64))`, f.product)
			external := sku
			if tc.synthetic {
				external = "product-" + f.product
			}
			exec(`INSERT INTO product_variant_external_sources(variant_id,source,source_variant_id,content_hash) VALUES($1,'joymarket',$2,repeat('0',64))`, sku, external)
			queue := func(quantity int) string {
				t.Helper()
				body := fmt.Sprintf(`{"edits":[{"operation":"stock","changes":{"new_stock":%d,"expectedStock":0,"reason":"counted"}}]}`, quantity)
				// Pre-policy requests still await the original decision.
				id, err := repo.RequestAmendment(context.Background(), f.supplier, repository.ProductAmendment{Product: f.product, Actor: f.user, Method: "PUT", Action: "existing", Operation: "revision", Changes: json.RawMessage(body)}, h.applyProductChange(""))
				if err != nil {
					t.Fatal(err)
				}
				return id
			}
			review := func(id, status string, want int) {
				t.Helper()
				r := httptest.NewRequest("POST", "/api/v1/admin/approvals/"+id+"/review", strings.NewReader(`{"status":"`+status+`","rejectionReason":"اصلاح شود"}`))
				r = r.WithContext(context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: reviewer, Role: "super_admin"}))
				w := httptest.NewRecorder()
				handleReviewApproval(w, r, r.Context(), id, admin, repo, h)
				if w.Code != want {
					t.Fatalf("review %d %s", w.Code, w.Body.String())
				}
			}
			check := func(active bool, qty int) {
				t.Helper()
				var ok bool
				err := db.QueryRow(`SELECT v.is_active=$2 AND v.stock=$3 AND p.stock=CASE WHEN $2 THEN $3 ELSE 0 END
					AND (SELECT coalesce(sum(quantity),0) FROM inventory_balances WHERE variant_id=v.id AND status='sellable')=$3
					FROM product_variants v JOIN products p ON p.id=v.product_id WHERE v.id=$1`, sku, active, qty).Scan(&ok)
				if err != nil || !ok {
					t.Fatalf("expected active=%v, quantity=%d: %v", active, qty, err)
				}
			}
			if tc.activate {
				review(queue(0), "approved", 200)
				check(false, 0)
			}
			id := queue(100)
			check(false, 0)
			review(id, "rejected", 200)
			check(false, 0)
			id = queue(100)
			if tc.name == "resubmit" {
				// The parent is still at zero when the underlying SKU changes.
				// An old approval cannot overwrite it. A fresh approval for the
				// same physical quantity must fix visibility without a second credit.
				if _, err := repo.AdjustProductStock(context.Background(), f.supplier, f.product, sku, 100, "counted", f.user); err != nil {
					t.Fatal(err)
				}
				check(false, 100)
				review(id, "approved", 409)
				review(id, "rejected", 200)
				id = queue(100)
				check(false, 100)
			}
			review(id, "approved", 200)
			review(id, "approved", 409)
			check(tc.activate, 100)
			if tc.activate {
				rr := httptest.NewRequest("PUT", productPrefix+f.product+"/revision", strings.NewReader(`{"edits":[{"operation":"stock","changes":{"new_stock":98,"expectedStock":100,"reason":"counted"}}]}`))
				ctx := context.WithValue(rr.Context(), userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
				ww := httptest.NewRecorder()
				h.productEndpoint("")(ww, rr.WithContext(context.WithValue(ctx, supplierIDKey, f.supplier)))
				if ww.Code != 200 {
					t.Fatal(ww.Code, ww.Body.String())
				}
				check(true, 98)
			}
			if tc.activate {
				ctx := context.Background()
				catalog := repository.NewCatalogRepository(db)
				stores := repository.NewStoreRepository(db)
				w := httptest.NewRecorder()
				handleProductDetail(w, httptest.NewRequest("GET", "/api/v1/products/"+f.product, nil), ctx, catalog, stores, h.pricingRepo, f.product, repo)
				var p ProductDetailResponse
				if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &p) != nil || p.Stock != 98 || !p.IsActive || len(p.Variants) != 1 || p.Variants[0].ID != sku || p.Variants[0].OnDemand {
					t.Fatalf("public detail %d %s", w.Code, w.Body.String())
				}
				w = httptest.NewRecorder()
				handleProductsList(w, httptest.NewRequest("GET", "/api/v1/products/?in_stock=true&id="+f.product, nil), ctx, catalog, stores, h.pricingRepo, repo)
				var page ProductListPageResponse
				if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &page) != nil {
					t.Fatalf("catalog %d %s", w.Code, w.Body.String())
				}
				if len(page.Items) != 1 || page.Items[0].ID != f.product || page.Items[0].Stock != 98 {
					t.Fatalf("missing from in-stock list of %d", page.Total)
				}
				v := p.Variants[0]
				for _, qty := range []int{1, 98, 99} {
					err := repository.ValidateSKUQuantity(v.InventoryMode, v.IsActive, v.Stock, v.MinCartQty, v.MaxCartQty, qty)
					if (err == nil) != (qty <= 98) {
						t.Fatalf("purchase %d: %v", qty, err)
					}
				}
			}
		})
	}
}
