package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestCustomerOrderHistoryPagesWithinStoreAndStage(t *testing.T) {
	db := opsHTTPDB(t)
	buyer, other := uuid.NewString(), uuid.NewString()
	base := uuid.NewString()[:10]
	shop, elsewhere := "history-shop-"+base, "history-other-"+base
	for _, account := range []string{buyer, other} {
		if _, err := db.Exec(`INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'test buyer')`, account, account[:8]+account[9:13]); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() {
		_, _ = db.Exec(`DELETE FROM orders WHERE customer_user_id IN ($1,$2)`, buyer, other)
		_, _ = db.Exec(`DELETE FROM stores WHERE id IN ($1,$2)`, shop, elsewhere)
		_, _ = db.Exec(`DELETE FROM users WHERE id IN ($1,$2)`, buyer, other)
	})
	for _, store := range []string{shop, elsewhere} {
		if _, err := db.Exec(`INSERT INTO stores(id,slug,name,owner_name) VALUES($1,$1,'Test shop','Test')`, store); err != nil {
			t.Fatal(err)
		}
	}
	for _, row := range []struct{ suffix, account, store, status, payment string }{
		{"a", buyer, shop, "pending", "failed"},
		{"b", buyer, shop, "processing", "failed"},
		{"c", buyer, shop, "processing", "pending"},
		{"d", buyer, elsewhere, "pending", "failed"},
		{"e", other, shop, "pending", "failed"},
	} {
		id := "hist-" + base + "-" + row.suffix
		if _, err := db.Exec(`INSERT INTO orders(id,order_number,customer_user_id,store_id,store_name,total_amount,payable_amount,customer_full_name,
			customer_phone,customer_province,customer_city,customer_address,customer_postal_code,tracking_code,status,payment_status,created_at)
			VALUES($1,$1,$2,$3,'Test',100,100,'test','09000000000','test','test','test','0000000000',$1,$4,$5,'2026-10-10T10:00:00Z')`, id, row.account, row.store, row.status, row.payment); err != nil {
			t.Fatal(err)
		}
	}
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: buyer, Role: "customer"})
	orders := repository.NewOrderRepository(db)
	fetch := func(query url.Values, want int) repository.ListPage[domain.Order] {
		t.Helper()
		r := httptest.NewRequest(http.MethodGet, "/api/v1/orders?"+query.Encode(), nil).WithContext(ctx)
		w := httptest.NewRecorder()
		handleListOrders(w, r, ctx, orders)
		if w.Code != want {
			t.Fatalf("HTTP %d, want %d: %s", w.Code, want, w.Body.String())
		}
		var result struct {
			Orders     []domain.Order `json:"orders"`
			HasMore    bool           `json:"hasMore"`
			NextCursor string         `json:"nextCursor"`
		}
		if want == http.StatusOK {
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return repository.ListPage[domain.Order]{Items: result.Orders, HasMore: result.HasMore, NextCursor: result.NextCursor}
	}
	query := url.Values{"storeId": {shop}, "stage": {"payment_failed"}, "limit": {"1"}}
	first := fetch(query, http.StatusOK)
	if len(first.Items) != 1 || first.Items[0].ID != "hist-"+base+"-b" || !first.HasMore || first.NextCursor == "" {
		t.Fatalf("incorrect first page after store and stage filters: %+v", first)
	}
	query.Set("cursor", first.NextCursor)
	last := fetch(query, http.StatusOK)
	if len(last.Items) != 1 || last.Items[0].ID != "hist-"+base+"-a" || last.HasMore || last.NextCursor != "" {
		t.Fatalf("incorrect last page at the same timestamp: %+v", last)
	}
	query = url.Values{"storeId": {shop}, "orderId": {"hist-" + base + "-e"}}
	if page := fetch(query, http.StatusOK); len(page.Items) != 0 {
		t.Fatal("order list returned a record owned by a different account")
	}
	query.Set("orderId", "hist-"+base+"-d")
	if page := fetch(query, http.StatusOK); len(page.Items) != 0 {
		t.Fatal("order list returned a record from a different storefront")
	}
	query.Set("orderId", "hist-"+base+"-a")
	if page := fetch(query, http.StatusOK); len(page.Items) != 1 || page.Items[0].ID != "hist-"+base+"-a" {
		t.Fatal("could not find the requested order in its storefront")
	}
	query.Set("stage", "unknown")
	fetch(query, http.StatusBadRequest)
}
