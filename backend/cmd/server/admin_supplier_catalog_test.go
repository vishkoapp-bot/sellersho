package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/drup/platform/internal/repository"
)

func TestAdminSupplierCatalogIsScopedAndPaged(t *testing.T) {
	db := supplierFlowDB(t)
	supplier, other := supplierFlowSeed(t, db), supplierFlowSeed(t, db)
	inactiveID := supplier.product + "-inactive"
	if _, err := db.Exec(`UPDATE products SET title='کیف چرمی', is_active=TRUE WHERE id IN ($1,$2)`, supplier.product, other.product); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO products(id,slug,title,supplier_id,original_price,supplier_base_cost,is_active) VALUES($1,$1,'کیف قدیمی',$2,2000,1000,FALSE)`, inactiveID, supplier.supplier); err != nil {
		t.Fatal(err)
	}
	h := NewSupplierHandlers(repository.NewSupplierRepository(db), nil, false)
	request := func(query string, want int) repository.ListPage[repository.AdminSupplierCatalogProduct] {
		t.Helper()
		w := httptest.NewRecorder()
		h.HandleAdminSupplierCatalog(w, httptest.NewRequest(http.MethodGet, "/products?"+query, nil), supplier.supplier)
		if w.Code != want {
			t.Fatalf("%d != %d: %s", w.Code, want, w.Body)
		}
		var result repository.ListPage[repository.AdminSupplierCatalogProduct]
		if want == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}
	first := request("limit=1", http.StatusOK)
	second := request("limit=1&cursor="+url.QueryEscape(first.NextCursor), http.StatusOK)
	if !first.HasMore || second.HasMore || len(first.Items) != 1 || len(second.Items) != 1 || first.Items[0].ID == second.Items[0].ID {
		t.Fatalf("incorrect pagination: %+v %+v", first, second)
	}
	active := request("status=active&q="+url.QueryEscape("كيف‌چرمي"), http.StatusOK)
	if len(active.Items) != 1 || active.Items[0].ID != supplier.product || !active.Items[0].Active {
		t.Fatalf("active search did not stay scoped: %+v", active)
	}
	inactive := request("status=inactive", http.StatusOK)
	if len(inactive.Items) != 1 || inactive.Items[0].ID != inactiveID || inactive.Items[0].Active {
		t.Fatalf("inactive filter did not stay scoped: %+v", inactive)
	}
	request("cursor=invalid", http.StatusBadRequest)
}
