package main

import (
	"context"
	"encoding/json"
	"github.com/drup/platform/internal/auth"
	"net/http/httptest"
	"net/url"
	"slices"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
)

func TestAdminProposalQueueReadsSupplierSubmissions(t *testing.T) {
	db := supplierFlowDB(t)
	fixture := supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	id, err := repo.ProposeProduct(context.Background(), fixture.supplier, map[string]interface{}{"title": "Admin queue regression", "supplierBaseCost": float64(1234)})
	if err != nil {
		t.Fatal(err)
	}
	defer db.Exec(`DELETE FROM pending_approvals WHERE id=$1`, id)
	h := NewSupplierHandlers(repo, nil, false)
	w := httptest.NewRecorder()
	h.HandleGetProposals(w, httptest.NewRequest("GET", "/api/v1/admin/products/proposals", nil))
	if w.Code != 200 {
		t.Fatal(w.Code, w.Body.String())
	}
	var rows []map[string]interface{}
	if err = json.Unmarshal(w.Body.Bytes(), &rows); err != nil {
		t.Fatal(err)
	}
	for _, row := range rows {
		if row["id"] == id {
			if row["supplierId"] != fixture.supplier || row["supplierName"] != "Audit supplier" {
				t.Fatalf("admin queue did not return the registered supplier id and name: %v, %v", row["supplierId"], row["supplierName"])
			}
			return
		}
	}
	t.Fatal("supplier submission missing from admin queue")
}

func TestProposalCorrectionAndPublicationKeepExactSupplierProduct(t *testing.T) {
	db := supplierFlowDB(t)
	owner := supplierFlowSeed(t, db)
	other := supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	ctx := context.Background()
	id, err := repo.ProposeProduct(ctx, owner.supplier, map[string]interface{}{
		"title": "Audit product", "description": "Draft description", "categorySlug": "digital",
		"supplierBaseCost": float64(1000), "stock": float64(3), "supplierWarehouseId": owner.warehouse,
		"productId": other.product,
	})
	if err != nil {
		t.Fatal(err)
	}
	supplierRow := func() map[string]interface{} {
		t.Helper()
		rows, err := repo.GetSupplierProposals(ctx, owner.supplier)
		if err != nil {
			t.Fatal(err)
		}
		for _, row := range rows {
			if row["id"] == id {
				return row
			}
		}
		t.Fatal("proposal missing from the supplier's history")
		return nil
	}
	approvedFields := func() []repository.FieldDecision {
		t.Helper()
		dossier, err := repo.GetAdminFieldReview(ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		var decisions []repository.FieldDecision
		for key, value := range repository.ReviewLeaves(dossier["proposal"].(map[string]interface{})) {
			decisions = append(decisions, repository.FieldDecision{Key: key, Decision: "approved", ValueHash: repository.ReviewValueHash(value)})
		}
		return decisions
	}
	if row := supplierRow(); row["status"] != "pending" || row["product_id"] != nil || row["productId"] != nil {
		t.Fatalf("pending proposal carries an untrusted publication identity: %#v", row)
	}
	decisions := approvedFields()
	for i := range decisions {
		if decisions[i].Key == "/title" || decisions[i].Key == "/description" {
			decisions[i].Decision = "rejected"
			decisions[i].Reason = "Please correct the description and title"
		}
	}
	for i := 0; i < 2; i++ {
		if err := repo.SaveFieldReview(ctx, id, owner.user, decisions); err != nil {
			t.Fatal(err)
		}
	}
	var notices int
	if err := db.QueryRow(`SELECT COUNT(*) FROM notification_outbox WHERE kind='proposal_rejected' AND recipient_user_id=$1 AND payload->>'proposal_id'=$2`, owner.user, id).Scan(&notices); err != nil || notices != 1 {
		t.Fatalf("identical review must send one scoped correction notification, got %d (%v)", notices, err)
	}
	if _, err := repo.ApproveProposal(ctx, id, ""); err == nil || !strings.Contains(err.Error(), "field requires approval") {
		t.Fatalf("rejected proposal reached publication: %v", err)
	}
	if err := repo.ResubmitGranularReview(ctx, other.supplier, id, map[string]interface{}{"/title": "Out of scope"}); err == nil {
		t.Fatal("another supplier could revise this proposal")
	}
	if err := repo.ResubmitGranularReview(ctx, owner.supplier, id, map[string]interface{}{"/title": "Audit product"}); err != repository.ErrOutstandingCorrections {
		t.Fatalf("partial correction must be rolled back, got %v", err)
	}
	if row := supplierRow(); row["status"] != "rejected" {
		t.Fatalf("partial correction hid the remaining decision: %#v", row)
	}
	if err := repo.ResubmitGranularReview(ctx, owner.supplier, id, map[string]interface{}{"/title": "Audit product", "/description": "Corrected description"}); err != nil {
		t.Fatal(err)
	}
	if row := supplierRow(); row["status"] != "pending" {
		t.Fatalf("complete correction did not return to review: %#v", row)
	}
	if err := repo.SaveFieldReview(ctx, id, owner.user, approvedFields()); err != nil {
		t.Fatal(err)
	}
	product, err := repo.ApproveProposalWithWarehouse(ctx, id, "", owner.warehouse, owner.user)
	if err != nil || product == "" || product == owner.product || product == other.product {
		t.Fatalf("publish did not create a distinct product: %q (%v)", product, err)
	}
	var targetID string
	if err := db.QueryRow(`SELECT target_id FROM pending_approvals WHERE id=$1`, id).Scan(&targetID); err != nil || targetID != product {
		t.Fatalf("transaction did not save its product identity: %q (%v)", targetID, err)
	}
	if row := supplierRow(); row["product_id"] != product {
		t.Fatalf("supplier history points to the wrong product: %#v", row)
	}
	rows, err := repo.GetAllProposals(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var inQueue bool
	for _, row := range rows {
		if row["id"] == id {
			inQueue = row["product_id"] == product && row["supplierId"] == owner.supplier
		}
	}
	if !inQueue {
		t.Fatal("admin queue did not return the exact published product and supplier")
	}
	stores := repository.NewStoreRepository(db)
	catalog := repository.NewCatalogRepository(db)
	seller, _ := seedCandidateSeller(t, db)
	store := seedCandidateStore(t, db, stores, seller)
	candidates, _, err := stores.ListSellerProductCandidates(ctx, store.ID, repository.SellerProductCandidateFilter{IDs: []string{product}, Limit: 50})
	if err != nil || len(candidates) != 1 || candidates[0].ID != product || !candidates[0].IsActive {
		t.Fatalf("seller could not find the published product: %#v (%v)", candidates, err)
	}
	storePath := "/api/v1/products/?storeSlug=" + url.QueryEscape(store.Slug) + "&search=" + url.QueryEscape("Audit product")
	if slices.Contains(listIDs(storeScopedListCtx(t, catalog, stores, ctx, storePath)), product) {
		t.Fatal("product appeared in the buyer's store before its seller added it")
	}
	if err := stores.SaveStoreProducts(ctx, owner.user, store.Slug, []string{product}); err == nil {
		t.Fatal("supplier could change the seller's store assortment")
	}
	if err := stores.SaveStoreProducts(ctx, seller, store.Slug, []string{product}); err != nil {
		t.Fatal(err)
	}
	items := storeScopedListCtx(t, catalog, stores, ctx, storePath)
	if !slices.Equal(listIDs(items), []string{product}) {
		t.Fatalf("buyer search should return only the product added to this store, got %v", listIDs(items))
	}
	assertSupplierFieldsHidden(t, items[0])
	if price := listPrice(t, items[0]); price <= 0 {
		t.Fatal("no retail price for the published product", price)
	}
	if _, err := db.Exec(`UPDATE pending_approvals SET target_id=id WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	if row := supplierRow(); row["product_id"] != product {
		t.Fatalf("existing proposal did not recover its actual approval event: %#v", row)
	}
	if _, err := db.Exec(`UPDATE pending_approvals SET target_id=$2 WHERE id=$1`, id, other.product); err != nil {
		t.Fatal(err)
	}
	if row := supplierRow(); row["product_id"] != nil {
		t.Fatalf("supplier history exposed a different supplier's product: %#v", row)
	}
}

func TestAdminActiveCatalogReturnsSupplierNamesForPublishedProducts(t *testing.T) {
	db := supplierFlowDB(t)
	fixture := supplierFlowSeed(t, db)
	centralProductID := "central-" + fixture.product
	if _, err := db.Exec(`
		INSERT INTO products(id,title,slug,original_price,supplier_base_cost,platform_margin,stock,is_active)
		VALUES($1,'کالای واردشدهٔ فروشگاه مرکزی',$1,199900,199900,0,0,TRUE)
	`, centralProductID); err != nil {
		t.Fatal(err)
	}
	readCatalog := func() []struct{ ID, SupplierID, SupplierName string } {
		t.Helper()
		w := httptest.NewRecorder()
		wr69AdminProducts(w, httptest.NewRequest("GET", "/api/v1/admin/products/active-catalog", nil), db)
		if w.Code != 200 {
			t.Fatal(w.Code, w.Body.String())
		}
		var rows []struct{ ID, SupplierID, SupplierName string }
		if err := json.Unmarshal(w.Body.Bytes(), &rows); err != nil {
			t.Fatal(err)
		}
		return rows
	}
	foundSupplier := false
	foundCentral := false
	for _, row := range readCatalog() {
		if row.ID == fixture.product {
			foundSupplier = row.SupplierID == fixture.supplier && row.SupplierName == "Audit supplier"
		}
		if row.ID == centralProductID {
			foundCentral = row.SupplierID == "" && row.SupplierName == ""
		}
	}
	if !foundSupplier {
		t.Fatal("published product and its registered supplier name missing from active catalog")
	}
	if !foundCentral {
		t.Fatal("published central-catalogue product was missing or assigned a supplier")
	}
	if _, err := db.Exec(`UPDATE products SET is_active = FALSE WHERE id = $1`, fixture.product); err != nil {
		t.Fatal(err)
	}
	for _, row := range readCatalog() {
		if row.ID == fixture.product {
			t.Fatal("inactive product is visible in the active catalog")
		}
	}
	req := httptest.NewRequest("GET", "/api/v1/admin/products/active-catalog?inactive=1", nil)
	for _, role := range []string{"admin", "super_admin"} {
		w := httptest.NewRecorder()
		wr69AdminProducts(w, req.WithContext(context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: fixture.user, Role: role})), db)
		if w.Code != 200 || strings.Contains(w.Body.String(), `"id":"`+fixture.product+`"`) != (role == "super_admin") {
			t.Fatalf("inactive product scope for %s: %d", role, w.Code)
		}
	}
}
