package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestOrderTrackingReceiptScope(t *testing.T) {
	db, buyer, orderID, _ := fin003HTTPPaidOrder(t)
	orders := repository.NewOrderRepository(db)
	stores := repository.NewStoreRepository(db)
	trackingCode := "TRK-001-" + uuid.NewString()[:8]
	if _, err := db.Exec("UPDATE orders SET tracking_code = $1 WHERE id = $2", trackingCode, orderID); err != nil {
		t.Fatal(err)
	}
	var slug string
	if err := db.QueryRow("SELECT s.slug FROM orders o JOIN stores s ON s.id = o.store_id WHERE o.id = $1", orderID).Scan(&slug); err != nil {
		t.Fatal(err)
	}
	otherSlug := "track-fixture-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO stores(id, name, slug, owner_type, owner_name, status)
		VALUES($1,'Other shop',$1,'dropshipper','Fixture','active')`, otherSlug); err != nil {
		t.Fatal(err)
	}

	post := func(code, store string, mine bool, userID string) *httptest.ResponseRecorder {
		body, err := json.Marshal(map[string]any{"trackingCode": code, "storeSlug": store, "mine": mine})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/v1/orders/track/", bytes.NewReader(body))
		if userID != "" {
			ctx := context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: userID, Role: "customer"})
			req = req.WithContext(ctx)
		}
		w := httptest.NewRecorder()
		handleTrackOrder(w, req, "", orders, stores)
		return w
	}

	public := post(strings.ToLower(trackingCode), slug, false, "")
	var summary map[string]string
	if public.Code != http.StatusOK || json.Unmarshal(public.Body.Bytes(), &summary) != nil ||
		len(summary) != 2 || summary["trackingCode"] != trackingCode || summary["status"] == "" ||
		public.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("unexpected public tracking response: %d %s", public.Code, public.Body)
	}
	if other := post(trackingCode, otherSlug, false, ""); other.Code != http.StatusNotFound {
		t.Fatalf("public tracking across stores returned %d", other.Code)
	}
	if guest := post(orderID, slug, true, ""); guest.Code != http.StatusUnauthorized {
		t.Fatalf("anonymous lookup of private receipt returned %d", guest.Code)
	}
	if other := post(orderID, slug, true, uuid.NewString()); other.Code != http.StatusNotFound {
		t.Fatalf("another customer's lookup returned %d", other.Code)
	}
	if wrongShop := post(orderID, otherSlug, true, buyer); wrongShop.Code != http.StatusNotFound {
		t.Fatalf("private tracking across stores returned %d", wrongShop.Code)
	}
	short := strings.TrimPrefix(trackingCode, "TRK-")
	persian := strings.Replace(short, "001-", "۰۰۱-", 1)
	for _, code := range []string{short, persian, strings.ToLower(short)} {
		found := post(code, slug, false, "")
		if found.Code != http.StatusOK || found.Body.String() != public.Body.String() {
			t.Fatal("short public lookup must return only the same tracking summary")
		}
		if post(code, otherSlug, false, "").Code != http.StatusNotFound ||
			post(code, otherSlug, true, buyer).Code != http.StatusNotFound ||
			post(code, slug, true, uuid.NewString()).Code != http.StatusNotFound ||
			post(code, slug, true, "").Code != http.StatusUnauthorized {
			t.Fatal("short tracking lost its store or buyer scope")
		}
	}
	for _, code := range []string{orderID, trackingCode, short, persian} {
		owner := post(code, slug, true, buyer)
		var order struct{ ID string }
		if owner.Code != http.StatusOK || json.Unmarshal(owner.Body.Bytes(), &order) != nil || order.ID != orderID {
			t.Fatalf("owner lookup did not find the receipt: %d %s", owner.Code, owner.Body)
		}
	}
}
