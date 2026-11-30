package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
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

func TestAdminActiveCatalogReturnsSupplierNamesForPublishedProducts(t *testing.T) {
	db := supplierFlowDB(t)
	fixture := supplierFlowSeed(t, db)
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
	found := false
	for _, row := range readCatalog() {
		if row.ID == fixture.product {
			found = row.SupplierID == fixture.supplier && row.SupplierName == "Audit supplier"
		}
	}
	if !found {
		t.Fatal("published product and its registered supplier name missing from active catalog")
	}
	if _, err := db.Exec(`UPDATE products SET is_active = FALSE WHERE id = $1`, fixture.product); err != nil {
		t.Fatal(err)
	}
	for _, row := range readCatalog() {
		if row.ID == fixture.product {
			t.Fatal("inactive product is visible in the active catalog")
		}
	}
}
