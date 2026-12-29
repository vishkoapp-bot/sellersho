package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestAdminProductEditor(t *testing.T) {
	db := supplierFlowDB(t)
	f := supplierFlowSeed(t, db)
	actor := supplierFlowSeed(t, db).user
	repo := repository.NewSupplierRepository(db)
	h := NewSupplierHandlers(repo, nil, false)
	h.pricingRepo = repository.NewPricingRepository(db)
	call := func(role, method string, body any, want int) map[string]any {
		t.Helper()
		raw, _ := json.Marshal(body)
		req := httptest.NewRequest(method, adminEditorPrefix+f.product, strings.NewReader(string(raw)))
		w := httptest.NewRecorder()
		h.adminProductEditor("")(w, req.WithContext(context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: actor, Role: role})))
		if w.Code != want {
			t.Fatalf("%s: got %d want %d: %s", method, w.Code, want, w.Body.String())
		}
		var data map[string]any
		json.Unmarshal(w.Body.Bytes(), &data)
		return data
	}
	for _, role := range []string{"supplier", "admin"} {
		call(role, "GET", nil, 403)
		call(role, "PUT", nil, 403)
	}
	const admin = "super_admin"
	read := func() map[string]any { return call(admin, "GET", nil, 200)["snapshot"].(map[string]any) }
	line := func(op string, changes any) any { return map[string]any{"operation": op, "changes": changes} }
	niche := uuid.NewString()
	if _, err := db.Exec("INSERT INTO niches(id,title,slug,category_slug) VALUES($1,'example',$1,'digital')", niche); err != nil {
		t.Fatal(err)
	}
	snap := read()
	d := snap["details"].(map[string]any)
	d["title"] = "تصحیح کالا"
	d["categorySlug"] = "digital"
	d["description"] = strings.Repeat("کالا ", 12)
	d["nicheIds"] = []string{niche}
	d["preparationDays"] = 1
	d["fulfillmentMethod"] = "warehouse"
	photo := "/static/uploads/products/" + uuid.NewString() + ".webp"
	images := line("gallery", map[string]any{"images": []string{photo}})
	price := line("pricing", map[string]int{"new_supplier_base_cost": 1200})
	change := map[string]any{"version": snap["version"], "edits": []any{line("details", d), price, images, line("stock", map[string]any{"new_stock": 9, "expectedStock": 20, "reason": "counted"})}}
	call(admin, "PUT", change, 200)
	call(admin, "PUT", change, 409)
	current := read()
	p := current["product"].(map[string]any)
	if p["title"] != d["title"] || p["stock"] != float64(9) || p["supplierBaseCost"] != float64(1200) || p["imageUrl"] != photo {
		t.Fatal(p)
	}
	var records int
	if err := db.QueryRow("SELECT count(*) FROM audit_logs WHERE operator=$1 AND action='product.edit'", actor).Scan(&records); err != nil || records != 1 {
		t.Fatal(err, records)
	}
	if err := db.QueryRow("SELECT count(*) FROM pending_approvals WHERE target_id=$1 AND status='pending'", f.product).Scan(&records); err != nil || records != 0 {
		t.Fatal(err, records)
	}
	variant := uuid.NewString()
	if _, err := db.Exec("INSERT INTO product_variants(id,product_id,variant_name,spnc) VALUES($1,$2,'Green',$3)", variant, f.product, "SKU-"+strings.ToUpper(variant[:8])); err != nil {
		t.Fatal(err)
	}
	path := "variants/" + variant + "/"
	call(admin, "PUT", map[string]any{"version": read()["version"], "isActive": false, "edits": []any{
		line(path+"physical", map[string]any{"weightGrams": 241}),
		line(path+"model", map[string]any{"name": "New Green", "active": true, "shippingClass": "fragile", "taxClass": "standard"}),
		line(path+"cart-limits", map[string]int{"min_cart_qty": 2, "max_cart_qty": 9}),
		line(path+"gallery", map[string]any{"images": []string{photo}}),
	}}, 200)
	changed := read()
	m := changed["models"].([]any)[0].(map[string]any)
	if changed["product"].(map[string]any)["isActive"] != false || m["weight_grams"] != float64(241) || m["variant_name"] != "New Green" || m["max_cart_qty"] != float64(9) || len(m["images"].([]any)) != 1 {
		t.Fatal("variant edit", m)
	}
	call(admin, "PUT", map[string]any{"version": changed["version"], "isActive": true}, 200)
	if _, err := db.Exec("UPDATE products SET supplier_id=NULL,origin_supplier_warehouse_id=NULL WHERE id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	central := read()
	d["title"] = "کالای مرکزی"
	change = map[string]any{"version": central["version"], "edits": []any{line("details", d), price}}
	call(admin, "PUT", change, 400)
	if read()["version"] != central["version"] {
		t.Fatal("partial edit")
	}
	change["edits"] = []any{line("details", d), images}
	call(admin, "PUT", change, 200)
	if read()["product"].(map[string]any)["title"] != d["title"] {
		t.Fatal("central edit lost")
	}
}
