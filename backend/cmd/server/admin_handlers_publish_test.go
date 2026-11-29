package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func newReviewPublicationProposal(t *testing.T, db *sql.DB, supplier string, data map[string]any) string {
	t.Helper()
	if _, err := db.Exec(`CREATE UNIQUE INDEX IF NOT EXISTS test02_pfr_proposal_field_key ON proposal_field_reviews(proposal_id, field_key)`); err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	repo := repository.NewSupplierRepository(db)
	id, err := repo.ProposeProduct(ctx, supplier, data)
	if err != nil {
		t.Fatal(err)
	}
	var decisions []repository.FieldDecision
	for key, value := range repository.ReviewLeaves(data) {
		decisions = append(decisions, repository.FieldDecision{
			Key: key, Decision: "approved", ValueHash: repository.ReviewValueHash(value),
		})
	}
	if err := repo.SaveFieldReview(ctx, id, "test-admin", decisions); err != nil {
		t.Fatal(err)
	}
	return id
}

func newV2ReviewPublicationProposal(t *testing.T, db *sql.DB) (id, category, user, title string) {
	t.Helper()
	owner := supplierFlowSeed(t, db)
	suffix := uuid.NewString()[:8]
	category = "cat-g3-" + suffix
	title = "G3 publication " + suffix
	if _, err := db.Exec(`INSERT INTO categories(id,title,slug,icon_name) VALUES($1,'G3 fixture category',$1,'')`, category); err != nil {
		t.Fatal(err)
	}
	id = newReviewPublicationProposal(t, db, owner.supplier, map[string]any{
		"title": title, "categorySlug": category, "supplierBaseCost": float64(1000), "stock": float64(10),
		"schemaVersion": float64(2), "productType": "simple",
		"productSchema": map[string]any{"version": float64(2), "type": "simple", "attributes": []any{}},
		"variants": []any{map[string]any{
			"id": uuid.NewString(), "selection": map[string]any{}, "stock": float64(10),
			"supplier_base_cost": float64(1000), "is_active": true,
		}},
		"supplierWarehouseId": owner.warehouse, "weightGrams": float64(500),
		"lengthMm": float64(100), "widthMm": float64(100), "heightMm": float64(100),
		"fulfillmentMethod": "supplier_direct",
	})
	return id, category, owner.user, title
}

func postReviewPublication(t *testing.T, db *sql.DB, id, user string, warehouseID ...string) *httptest.ResponseRecorder {
	t.Helper()
	jwt := auth.NewJWTService(strings.Repeat("r", 32))
	token, err := jwt.GenerateToken(user, "09123456789", "Audit admin", "super_admin", time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	body := map[string]string{"status": "approved"}
	if len(warehouseID) > 0 {
		body["supplierWarehouseId"] = warehouseID[0]
	}
	payload, err := json.Marshal(body)
	if err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/v1/admin/approvals/"+id+"/review", strings.NewReader(string(payload)))
	req.Header.Set("Authorization", "Bearer "+token)
	res := httptest.NewRecorder()
	RequireRoles(jwt, "admin")(func(w http.ResponseWriter, r *http.Request) {
		handleReviewApproval(w, r, r.Context(), id, repository.NewAdminRepository(db), repository.NewSupplierRepository(db))
	})(res, req)
	return res
}

func assertReviewPublicationState(t *testing.T, db *sql.DB, id, title, wantStatus string, wantProduct bool) {
	t.Helper()
	var status string
	if err := db.QueryRow(`SELECT status FROM pending_approvals WHERE id=$1`, id).Scan(&status); err != nil || status != wantStatus {
		t.Fatalf("proposal status = %q, want %q, error: %v", status, wantStatus, err)
	}
	var exists bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM products WHERE title=$1)`, title).Scan(&exists); err != nil || exists != wantProduct {
		t.Fatalf("product exists = %t, want %t, error: %v", exists, wantProduct, err)
	}
}

func TestHandleReviewApproval_PublishSucceedsWhenReferencesValid(t *testing.T) {
	db := supplierFlowDB(t)
	id, _, user, title := newV2ReviewPublicationProposal(t, db)
	res := postReviewPublication(t, db, id, user)
	if res.Code != http.StatusOK {
		t.Fatalf("publish = %d %s", res.Code, res.Body.String())
	}
	var response struct {
		Success   bool   `json:"success"`
		Status    string `json:"status"`
		ProductID string `json:"productId"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &response); err != nil || !response.Success || response.Status != "approved" || response.ProductID == "" {
		t.Fatalf("unexpected publish response: %s (%v)", res.Body.String(), err)
	}
	assertReviewPublicationState(t, db, id, title, "approved", true)
	var publishedTitle string
	if err := db.QueryRow(`SELECT title FROM products WHERE id=$1`, response.ProductID).Scan(&publishedTitle); err != nil || publishedTitle != title {
		t.Fatalf("returned product title = %q, want %q, error: %v", publishedTitle, title, err)
	}
}

func TestHandleReviewApproval_PublishSurfacesCategoryCauseNotApprovalNotFound(t *testing.T) {
	db := supplierFlowDB(t)
	id, category, user, title := newV2ReviewPublicationProposal(t, db)
	deleted, err := db.Exec(`DELETE FROM categories WHERE id=$1`, category)
	if err != nil {
		t.Fatal(err)
	}
	if count, err := deleted.RowsAffected(); err != nil || count != 1 {
		t.Fatalf("deleted %d categories, want 1, error: %v", count, err)
	}
	var exists bool
	if err := db.QueryRow(`SELECT EXISTS(SELECT 1 FROM categories WHERE slug=$1)`, category).Scan(&exists); err != nil || exists {
		t.Fatalf("category still exists: %t, error: %v", exists, err)
	}
	res := postReviewPublication(t, db, id, user)
	if res.Code != http.StatusUnprocessableEntity || !strings.Contains(res.Body.String(), "invalid_publication_category") || strings.Contains(res.Body.String(), "sql:") {
		t.Fatalf("publish = %d %s, want 422 with a public category cause", res.Code, res.Body.String())
	}
	assertReviewPublicationState(t, db, id, title, "pending", false)
}

func TestHandleReviewApproval_PublishSurfacesWarehouseCauseNotApprovalNotFound(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	warehouse := uuid.NewString()
	if _, err := db.Exec(`INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name,is_active)
		VALUES($1,$2,'Inactive source','Test','Test',FALSE)`, warehouse, owner.supplier); err != nil {
		t.Fatal(err)
	}
	var variants []any
	for i, color := range []string{"red", "blue", "green", "black", "white"} {
		variants = append(variants, map[string]any{
			"variant_name": "color: " + color, "attributes": map[string]any{"color": color},
			"stock": float64(i + 1), "supplier_base_cost": float64(1000 + i*100),
		})
	}
	title := "G3 inactive warehouse " + warehouse
	id := newReviewPublicationProposal(t, db, owner.supplier, map[string]any{
		"title": title, "productType": "variable", "categorySlug": "digital",
		"description":      "Synthetic product for isolated review tests only",
		"supplierBaseCost": float64(1000), "stock": float64(15), "variants": variants,
		"imageUrls": []any{"/static/test-a.png", "/static/test-b.png"}, "imageUrl": "/static/test-a.png",
		"weightGrams": float64(100), "lengthMm": float64(100), "widthMm": float64(100), "heightMm": float64(100),
		"supplierWarehouseId": warehouse,
	})
	res := postReviewPublication(t, db, id, owner.user)
	if res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "publication_warehouse_unavailable") || strings.Contains(res.Body.String(), "sql:") {
		t.Fatalf("publish = %d %s, want 409 with a public supplier origin cause", res.Code, res.Body.String())
	}
	assertReviewPublicationState(t, db, id, title, "pending", false)
}

func TestHandleReviewApproval_TrackedWarehouseProductWithNoReviewedOrigin(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	foreign := supplierFlowSeed(t, db)
	category := "pub-colors-" + uuid.NewString()[:8]
	otherWarehouse := "pub-origin-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO categories(id,title,slug,icon_name) VALUES($1,'Publication colors',$1,'')`, category); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO dk_category_colors(category_id,dk_color_id,title) VALUES($1,1,'First'),($1,2,'Second')`, category); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name) VALUES($1,$2,'Confirmed stock source','Test','Test')`, otherWarehouse, owner.supplier); err != nil {
		t.Fatal(err)
	}
	title := "Publication with no reviewed origin " + category
	var variants []any
	var colors []any
	for index, label := range []string{"First", "Second"} {
		color := []string{"color:1", "color:2"}[index]
		colors = append(colors, map[string]any{"id": color, "label": label})
		variants = append(variants, map[string]any{
			"id": uuid.NewString(), "selection": map[string]any{"color": color},
			"stock": float64(20), "supplier_base_cost": float64(1000), "is_active": true,
		})
	}
	id := newReviewPublicationProposal(t, db, owner.supplier, map[string]any{
		"title": title, "categorySlug": category, "schemaVersion": float64(2), "productType": "variable",
		"productSchema": map[string]any{"version": float64(2), "type": "variable", "attributes": []any{
			map[string]any{"id": "color", "name": "رنگ", "role": "axis", "source": "color", "values": colors},
		}},
		"variants": variants, "fulfillmentMethod": "warehouse", "supplierWarehouseId": "",
	})
	res := postReviewPublication(t, db, id, owner.user)
	if res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "publication_warehouse_unavailable") {
		t.Fatalf("publish with ambiguous origin = %d %s, want actionable 409", res.Code, res.Body.String())
	}
	assertReviewPublicationState(t, db, id, title, "pending", false)

	req := httptest.NewRequest(http.MethodGet, "/api/v1/admin/product-field-reviews/"+id, nil)
	detail := httptest.NewRecorder()
	handleProductFieldReview(detail, req, repository.NewSupplierRepository(db))
	var review struct {
		Required   bool `json:"publicationWarehouseRequired"`
		Warehouses []struct {
			ID string `json:"id"`
		} `json:"publicationWarehouses"`
	}
	if err := json.Unmarshal(detail.Body.Bytes(), &review); detail.Code != http.StatusOK || err != nil || !review.Required {
		t.Fatalf("expected publication warehouse options: %d %s (%v)", detail.Code, detail.Body.String(), err)
	}
	listed := map[string]bool{}
	for _, warehouse := range review.Warehouses {
		listed[warehouse.ID] = true
	}
	if len(listed) != 2 || !listed[otherWarehouse] || !listed[owner.warehouse] {
		t.Fatalf("expected only the active owned warehouses, got %+v", review.Warehouses)
	}

	res = postReviewPublication(t, db, id, owner.user, foreign.warehouse)
	if res.Code != http.StatusConflict || !strings.Contains(res.Body.String(), "publication_warehouse_unavailable") {
		t.Fatalf("publish with a foreign warehouse = %d %s, want actionable 409", res.Code, res.Body.String())
	}
	assertReviewPublicationState(t, db, id, title, "pending", false)

	res = postReviewPublication(t, db, id, owner.user, otherWarehouse)
	if res.Code != http.StatusOK {
		t.Fatalf("publish with confirmed origin = %d %s", res.Code, res.Body.String())
	}
	assertReviewPublicationState(t, db, id, title, "approved", true)
	var product, origin string
	var stock, balances, quantities int
	if err := db.QueryRow(`SELECT id,origin_supplier_warehouse_id,stock FROM products WHERE title=$1`, title).
		Scan(&product, &origin, &stock); err != nil || origin != otherWarehouse || stock != 40 {
		t.Fatalf("published origin = %q, product stock = %d (%v)", origin, stock, err)
	}
	if err := db.QueryRow(`SELECT COUNT(*),COALESCE(SUM(quantity),0) FROM inventory_balances WHERE product_id=$1 AND supplier_warehouse_id=$2 AND status='sellable'`, product, otherWarehouse).
		Scan(&balances, &quantities); err != nil || balances != 2 || quantities != 40 {
		t.Fatalf("published balances = %d, quantity = %d (%v)", balances, quantities, err)
	}
	var recordedActor string
	if err := db.QueryRow(`SELECT operator FROM audit_logs WHERE action='publication_warehouse_confirmed' AND details::jsonb->>'proposal_id'=$1`, id).
		Scan(&recordedActor); err != nil || recordedActor != "admin:"+owner.user {
		t.Fatalf("manual warehouse selection audit = %q (%v)", recordedActor, err)
	}
}

func TestHandleReviewApproval_UnknownIdStillReturnsApprovalNotFound(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	res := postReviewPublication(t, db, "does-not-exist", owner.user)
	if res.Code != http.StatusNotFound || strings.TrimSpace(res.Body.String()) != `{"error":"Approval not found"}` {
		t.Fatalf("publish = %d %s, want 404 with Approval not found", res.Code, res.Body.String())
	}
}
