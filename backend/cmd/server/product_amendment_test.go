package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestSupplierAmendments(t *testing.T) {
	db := supplierFlowDB(t)
	f := supplierFlowSeed(t, db)
	other := supplierFlowSeed(t, db)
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
	notice := func(user, id, field string) {
		t.Helper()
		var count int
		if err := db.QueryRow("SELECT count(*) FROM notification_outbox WHERE recipient_user_id=$1 AND payload->>$2=$3", user, field, id).Scan(&count); err != nil || count != 1 {
			t.Fatalf("notice %s %d %v", field, count, err)
		}
	}
	call := func(supplier, method, path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, productPrefix+f.product+"/"+path, strings.NewReader(body))
		ctx := context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
		w := httptest.NewRecorder()
		h.productEndpoint("")(w, r.WithContext(context.WithValue(ctx, supplierIDKey, supplier)))
		return w
	}
	queue := func(path, body string) string {
		t.Helper()
		// Seed outstanding pre-policy approvals directly. They must still be
		// reviewable but new submissions must not enter this legacy queue.
		if path == "availability" || path == "stock" || path == "pricing" || strings.HasSuffix(path, "/pricing") || path == "revision" && strings.Contains(body, "/pricing") || path == "revision" && strings.Contains(body, `"pricing"`) {
			id, err := repo.RequestAmendment(context.Background(), f.supplier, repository.ProductAmendment{Product: f.product, Operation: path, Actor: f.user, Action: productAction("PUT", path), Method: "PUT", Changes: json.RawMessage(body)}, h.applyProductChange(""))
			if err != nil {
				t.Fatal(err)
			}
			return id
		}
		w := call(f.supplier, "PUT", path, body)
		var p struct {
			ID string `json:"amendmentId"`
		}
		if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &p) != nil || p.ID == "" {
			t.Fatalf("%s queue %d %s", path, w.Code, w.Body.String())
		}
		return p.ID
	}
	review := func(id, role, status string, want int) {
		t.Helper()
		r := httptest.NewRequest("POST", "/api/v1/admin/approvals/"+id+"/review", strings.NewReader(`{"status":"`+status+`","rejectionReason":"اصلاح شود"}`))
		r = r.WithContext(context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: reviewer, Role: role}))
		w := httptest.NewRecorder()
		handleReviewApproval(w, r, r.Context(), id, admin, repo, h)
		if w.Code != want {
			t.Fatalf("review %s %d expected %d: %s", role, w.Code, want, w.Body.String())
		}
	}
	check := func(expr string, want bool) {
		t.Helper()
		var ok bool
		if err := db.QueryRow("SELECT "+expr+" FROM products WHERE id=$1", f.product).Scan(&ok); err != nil || ok != want {
			t.Fatalf("%s want %t got %t %v", expr, want, ok, err)
		}
	}
	if _, err := db.Exec("UPDATE products SET is_active=true WHERE id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	if call(other.supplier, "PUT", "availability", `{"isActive":false}`).Code != 404 {
		t.Fatal("cross supplier update")
	}
	// Exercise both migration directions before history exists. Use a
	// transaction so the isolated schema is unchanged even on failure.
	migration := func(direction string) error {
		t.Helper()
		sql, err := os.ReadFile("../../migrations/202612290001_product_amendments." + direction + ".sql")
		if err != nil {
			t.Fatal(err)
		}
		tx, err := db.Begin()
		if err != nil {
			t.Fatal(err)
		}
		defer tx.Rollback()
		if _, err = tx.Exec(string(sql)); err != nil {
			return err
		}
		var widened bool
		err = tx.QueryRow("SELECT pg_get_constraintdef(oid) LIKE '%product_amendment%' FROM pg_constraint WHERE conrelid='pending_approvals'::regclass AND conname='pending_approvals_entity_type_check'").Scan(&widened)
		if err != nil || widened != (direction == "up") {
			t.Fatalf("migration %s: %v %v", direction, widened, err)
		}
		return nil
	}
	for _, direction := range []string{"down", "up"} {
		if err := migration(direction); err != nil {
			t.Fatal(err)
		}
	}
	id := queue("availability", `{"isActive":false}`)
	if queue("availability", `{"isActive":false}`) != id {
		t.Fatal("duplicate request")
	}
	check("is_active", true)
	if err := migration("down"); err == nil || !strings.Contains(err.Error(), "pending_approvals_entity_type_check") {
		t.Fatalf("rollback must preserve pending history: %v", err)
	}
	notice(reviewer, id, "approval_id")
	review(id, "admin", "approved", 403)
	review(id, "super_admin", "rejected", 200)
	notice(f.user, id, "proposal_id")
	check("is_active", true)
	review(id, "super_admin", "approved", 409)
	id = queue("availability", `{"isActive":false}`)
	review(id, "super_admin", "approved", 200)
	check("is_active", false)
	notice(f.user, id, "proposal_id")
	review(id, "super_admin", "approved", 409)
	id = queue("pricing", `{"new_supplier_base_cost":800,"reason":"correction"}`)
	check("supplier_base_cost=1000", true)
	review(id, "super_admin", "approved", 200)
	check("supplier_base_cost=800", true)
	id = queue("pricing", `{"new_supplier_base_cost":2400,"reason":"test"}`)
	check("supplier_base_cost=800", true)
	review(id, "super_admin", "approved", 200)
	check("supplier_base_cost=2400", true)
	id = queue("stock", `{"new_stock":21,"reason":"correction"}`)
	check("stock=20", true)
	if _, err := db.Exec("UPDATE products SET stock=19 WHERE id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	review(id, "super_admin", "approved", 409)
	check("stock=19", true)
	review(id, "super_admin", "rejected", 200)
	id = queue("stock", `{"new_stock":21,"reason":"correction"}`)
	review(id, "super_admin", "approved", 200)
	check("stock=21", true)
	niche := uuid.NewString()
	if _, err := db.Exec("INSERT INTO niches(id,title,slug,category_slug) VALUES($1,'example',$1,'digital')", niche); err != nil {
		t.Fatal(err)
	}
	w := call(f.supplier, "GET", "details", "")
	var d repository.SupplierDetails
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &d) != nil {
		t.Fatalf("read: %d %s", w.Code, w.Body.String())
	}
	d.Title = "ویرایش کالا"
	d.Description = strings.Repeat("کالا ", 10)
	d.Category = "digital"
	d.Niches = []string{niche}
	d.Preparation = 2
	d.Fulfillment = "warehouse"
	d.PackWidth = 10
	d.PackHeight = 15
	d.PackLength = 20
	data, _ := json.Marshal(d)
	id = queue("details", string(data))
	check("title='Audit product'", true)
	review(id, "super_admin", "approved", 200)
	check("title='ویرایش کالا' AND packaging_length_mm=20 AND stock=21 AND supplier_base_cost=2400", true)
	batch := `{"edits":[{"operation":"pricing","changes":{"new_supplier_base_cost":2200}},{"operation":"stock","changes":{"new_stock":17,"expectedStock":21,"reason":"counted"}}]}`
	if _, err := db.Exec(`INSERT INTO supplier_members(supplier_id,user_id,role_key,permissions) VALUES($1,$2,'products','["products.manage"]')`, f.supplier, other.user); err != nil {
		t.Fatal(err)
	}
	owner := f.user
	f.user = other.user
	if w = call(f.supplier, "PUT", "revision", batch); w.Code != 403 {
		t.Fatalf("stock without inventory.manage: %d", w.Code)
	}
	f.user = owner
	for _, invalid := range []string{
		strings.Replace(batch, "pricing", "revision", 1), strings.Replace(batch, "pricing", "images", 1),
		strings.Replace(batch, "17", "-1", 1), strings.Replace(batch, "pricing", "variants/invalid/pricing", 1),
		strings.Replace(batch, `"new_stock"`, `"variantId":"invalid","new_stock"`, 1),
		strings.Replace(batch, "stock\",", "pricing\",", 1),
	} {
		if w = call(f.supplier, "PUT", "revision", invalid); w.Code < 400 || w.Code >= 500 {
			t.Fatal("invalid revision", w.Code)
		}
	}
	id = queue("revision", batch)
	notice(reviewer, id, "approval_id")
	check("stock=21 AND supplier_base_cost=2400", true)
	review(id, "admin", "approved", 403)
	review(id, "super_admin", "rejected", 200)
	check("stock=21 AND supplier_base_cost=2400", true)
	id = queue("revision", batch)
	if _, err := db.Exec("UPDATE products SET stock=20 WHERE id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	review(id, "super_admin", "approved", 409)
	check("stock=20 AND supplier_base_cost=2400", true)
	review(id, "super_admin", "rejected", 200)
	id = queue("revision", strings.Replace(batch, "21", "20", 1))
	check("stock=20 AND supplier_base_cost=2400", true)
	review(id, "super_admin", "approved", 200)
	check("stock=17 AND supplier_base_cost=2200", true)
	notice(f.user, id, "proposal_id")
	d.Title = "ویرایش هم‌زمان"
	data, _ = json.Marshal(d)
	id = queue("revision", `{"edits":[{"operation":"details","changes":`+string(data)+`},{"operation":"pricing","changes":{"new_supplier_base_cost":2600}},{"operation":"stock","changes":{"new_stock":16,"expectedStock":17,"reason":"counted"}}]}`)
	check("title='ویرایش کالا' AND stock=17 AND supplier_base_cost=2200", true)
	review(id, "super_admin", "approved", 200)
	check("title='ویرایش هم‌زمان' AND stock=16 AND supplier_base_cost=2600", true)
	id = queue("supply-option", `{"supply_option":"3day"}`)
	check("coalesce(supply_option,'1day')='3day'", false)
	review(id, "super_admin", "approved", 200)
	check("supply_option='3day'", true)
	if _, err := db.Exec("INSERT INTO product_images(product_id,image_url,sort_order) VALUES($1,'/static/uploads/products/first.webp',0),($1,'/static/uploads/products/second.webp',1)", f.product); err != nil {
		t.Fatal(err)
	}
	var cover string
	if err := db.QueryRow("SELECT id FROM product_images WHERE product_id=$1 AND sort_order=1", f.product).Scan(&cover); err != nil {
		t.Fatal(err)
	}
	id = queue("images/"+cover+"/cover", "")
	check("coalesce(image_url,'')='/static/uploads/products/second.webp'", false)
	review(id, "super_admin", "approved", 200)
	check("image_url='/static/uploads/products/second.webp'", true)
	w = call(f.supplier, "DELETE", "images/"+cover, "")
	var removal struct {
		ID string `json:"amendmentId"`
	}
	if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &removal) != nil || removal.ID == "" {
		t.Fatal(w.Code, w.Body.String())
	}
	check("image_url='/static/uploads/products/second.webp'", true)
	review(removal.ID, "super_admin", "approved", 200)
	check("image_url='/static/uploads/products/first.webp'", true)
	var lastPhoto string
	if err := db.QueryRow("SELECT id FROM product_images WHERE product_id=$1", f.product).Scan(&lastPhoto); err != nil {
		t.Fatal(err)
	}
	if w = call(f.supplier, "DELETE", "images/"+lastPhoto, ""); w.Code != 400 {
		t.Fatal(w.Code, w.Body.String())
	}
	w = call(f.supplier, "POST", "variants", `{"variant_name":"New model","attributes":{"size":"large"}}`)
	var added struct {
		ID string `json:"amendmentId"`
	}
	if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &added) != nil || added.ID == "" {
		t.Fatal(w.Code, w.Body.String())
	}
	check("NOT EXISTS(SELECT 1 FROM product_variants WHERE product_id=$1 AND variant_name='New model')", true)
	review(added.ID, "super_admin", "approved", 200)
	var model string
	if err := db.QueryRow("SELECT id FROM product_variants WHERE product_id=$1 AND variant_name='New model'", f.product).Scan(&model); err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct{ op, body, expr string }{
		{"physical", `{"weightGrams":320}`, "weight_grams=320"},
		{"cart-limits", `{"min_cart_qty":2,"max_cart_qty":7}`, "min_cart_qty=2 AND max_cart_qty=7"},
		{"pricing", `{"supplierBaseCost":2100}`, "supplier_base_cost=2100"},
		{"model", `{"name":"updated","active":true,"shippingClass":"fragile","taxClass":"standard"}`, "variant_name='updated' AND shipping_class='fragile'"},
	} {
		id = queue("variants/"+model+"/"+tc.op, tc.body)
		expr := "EXISTS(SELECT 1 FROM product_variants WHERE product_id=$1 AND id='" + model + "' AND " + tc.expr + ")"
		check(expr, false)
		review(id, "super_admin", "approved", 200)
		check(expr, true)
	}
	if _, err := db.Exec("UPDATE products SET fulfillment_method='supplier_direct',origin_supplier_warehouse_id=NULL WHERE id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("POST", productPrefix+"origin/bulk", strings.NewReader(`{"warehouseId":"`+f.warehouse+`"}`))
	ctx := context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "supplier"})
	w = httptest.NewRecorder()
	h.productEndpoint("")(w, r.WithContext(context.WithValue(ctx, supplierIDKey, f.supplier)))
	added.ID = ""
	if w.Code != 202 || json.Unmarshal(w.Body.Bytes(), &added) != nil || added.ID == "" {
		t.Fatalf("bulk %d %s", w.Code, w.Body.String())
	}
	check("origin_supplier_warehouse_id IS NULL", true)
	review(added.ID, "super_admin", "approved", 200)
	check("origin_supplier_warehouse_id IS NULL", false)
	photo := "/static/uploads/products/" + uuid.NewString() + ".webp"
	revision := `{"edits":[{"operation":"gallery","changes":{"images":["` + photo + `","/static/uploads/products/first.webp"]}},{"operation":"variants/` + model + `/remove","changes":{"remove":true}},{"operation":"variants/` + uuid.NewString() + `/add","changes":{"name":"Replacement","images":["` + photo + `"],"supplierBaseCost":1700}},{"operation":"pricing","changes":{"new_supplier_base_cost":2500}}]}`
	for _, invalid := range []string{strings.Replace(revision, photo, "https://example.com/test", 1), strings.Replace(revision, `["`+photo+`","/static/uploads/products/first.webp"]`, "[]", 1)} {
		if w = call(f.supplier, "PUT", "revision", invalid); w.Code != 400 {
			t.Fatal(w.Code, w.Body.String())
		}
	}
	id = queue("revision", revision)
	if _, err := db.Exec("UPDATE product_images SET image_url='/static/uploads/products/superseded.webp' WHERE product_id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	review(id, "super_admin", "approved", 409)
	review(id, "super_admin", "rejected", 200)
	if _, err := db.Exec("UPDATE product_images SET image_url='/static/uploads/products/first.webp' WHERE product_id=$1", f.product); err != nil {
		t.Fatal(err)
	}
	oldState := "image_url='/static/uploads/products/first.webp' AND supplier_base_cost=2600 AND EXISTS(SELECT FROM product_variants WHERE id='" + model + "')"
	id = queue("revision", revision)
	check(oldState, true)
	review(id, "super_admin", "rejected", 200)
	check(oldState, true)
	id = queue("revision", revision)
	review(id, "super_admin", "approved", 200)
	check("image_url='"+photo+"' AND supplier_base_cost=2500 AND NOT EXISTS(SELECT FROM product_variants WHERE id='"+model+"') AND EXISTS(SELECT FROM product_variants v JOIN product_variant_images i ON i.variant_id=v.id WHERE v.product_id=$1 AND v.variant_name='Replacement' AND v.supplier_base_cost=1700 AND i.image_url='"+photo+"')", true)
	// Tracked model changes share the approval transaction with their stock and price.
	f.product += "-tracked"
	sku := uuid.NewString()
	if _, err := db.Exec("INSERT INTO products(id,title,slug,supplier_id,original_price,supplier_base_cost,platform_margin,stock,origin_supplier_warehouse_id,schema_version,product_type,attribute_schema) VALUES($1,'Tracked',$1,$2,2000,1000,0,0,$3,2,'variable','{}')", f.product, f.supplier, f.warehouse); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO product_variants(id,product_id,variant_name,spnc,inventory_mode) VALUES($1,$2,'Blue',$3,'tracked')", sku, f.product, "SKU-"+strings.ToUpper(sku[:8])); err != nil {
		t.Fatal(err)
	}
	modelEdit := `{"edits":[{"operation":"stock","changes":{"variantId":"` + sku + `","new_stock":4,"reason":"counted","expectedStock":0}},{"operation":"variants/` + sku + `/pricing","changes":{"supplierBaseCost":880}},{"operation":"variants/` + sku + `/model","changes":{"name":"Blue revised","active":true}}]}`
	modelEdit = strings.Replace(modelEdit, `{"edits":[`, `{"edits":[{"operation":"variants/`+sku+`/physical","changes":{"weightGrams":320}},{"operation":"variants/`+sku+`/cart-limits","changes":{"min_cart_qty":2,"max_cart_qty":6}},{"operation":"availability","changes":{"isActive":false}},`, 1)
	id = queue("revision", modelEdit)
	check("is_active AND EXISTS(SELECT FROM product_variants WHERE product_id=$1 AND weight_grams IS DISTINCT FROM 320)", true)
	check("stock=0 AND EXISTS(SELECT FROM product_variants WHERE product_id=$1 AND variant_name='Blue' AND supplier_base_cost IS NULL)", true)
	review(id, "super_admin", "approved", 200)
	check("NOT is_active AND stock=4 AND EXISTS(SELECT FROM product_variants WHERE product_id=$1 AND weight_grams=320 AND max_cart_qty=6 AND stock=4 AND variant_name='Blue revised' AND supplier_base_cost=880)", true)
	review(id, "super_admin", "approved", 409)
	notice(f.user, id, "proposal_id")
	category := "revision-" + sku[:8]
	if _, err := db.Exec("INSERT INTO categories(id,title,slug,icon_name) VALUES($1,'Colors',$1,'')", category); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec("INSERT INTO dk_category_colors(category_id,dk_color_id,title) VALUES($1,1,'First'),($1,2,'Second')", category); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE products SET category_slug=$2,attribute_schema='{"version":2,"type":"variable","attributes":[{"id":"color","name":"رنگ","role":"axis","source":"color","values":[{"id":"color:1","label":"First"},{"id":"color:2","label":"Second"}]}]}' WHERE id=$1`, f.product, category); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`UPDATE product_variants SET selection='{"color":"color:1"}',is_default=true WHERE id=$1`, sku); err != nil {
		t.Fatal(err)
	}
	next := uuid.NewString()
	incoming := `{"edits":[{"operation":"variants/` + next + `/add","changes":{"selection":{"color":"color:2"},"name":"Second","stock":3,"supplierBaseCost":990,"images":["` + photo + `"]}},{"operation":"variants/` + sku + `/gallery","changes":{"images":["` + photo + `"]}}]}`
	id = queue("revision", strings.Replace(incoming, `"supplierBaseCost":990`, `"supplierBaseCost":null`, 1))
	review(id, "super_admin", "rejected", 200)
	id = queue("revision", incoming)
	check("stock=4 AND NOT EXISTS(SELECT FROM product_variants WHERE id='"+next+"')", true)
	review(id, "super_admin", "approved", 200)
	check("stock=7 AND EXISTS(SELECT FROM product_variants WHERE id='"+next+"' AND stock=3 AND supplier_base_cost=990) AND (SELECT count(*) FROM product_variant_images WHERE variant_id IN ('"+next+"','"+sku+"'))=2", true)
	if w = call(f.supplier, "PUT", "revision", `{"edits":[{"operation":"variants/`+next+`/remove","changes":{"remove":true}}]}`); w.Code != 400 {
		t.Fatal(w.Code, w.Body.String())
	}
	rows, err := repo.GetSupplierProposals(context.Background(), f.supplier)
	if err != nil || len(rows) < 6 {
		t.Fatalf("history %d %v", len(rows), err)
	}
}
