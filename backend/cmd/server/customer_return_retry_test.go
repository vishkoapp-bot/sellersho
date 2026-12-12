package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestCustomerReturnCreationRetryHTTP(t *testing.T) {
	db, buyer, orderID, _ := fin003HTTPPaidOrder(t)
	productID := supplierFlowSeed(t, db).product
	itemID, otherItemID, orderNumber := uuid.NewString(), uuid.NewString(), "RETURN-"+uuid.NewString()[:12]
	if _, err := db.Exec(`UPDATE orders SET status='delivered_confirmed',order_number=$2,confirmed_at=NOW(),
		return_window_ends_at=NOW()+INTERVAL '2 days' WHERE id=$1`, orderID, orderNumber); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO order_items(id,order_id,product_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price)
		VALUES($1,$3,$4,3,1000,0,1000,2000),($2,$3,$4,3,1000,0,1000,2000)`, itemID, otherItemID, orderID, productID); err != nil {
		t.Fatal(err)
	}

	repo := repository.NewOrderRepository(db)
	file := func(user, order, key, body string) *httptest.ResponseRecorder {
		ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: user, Role: "customer"})
		req := httptest.NewRequest(http.MethodPost, "/", strings.NewReader(body)).WithContext(ctx)
		if key != "" {
			req.Header.Set("Idempotency-Key", key)
		}
		response := httptest.NewRecorder()
		handleOrderReturn(response, req, ctx, order, repo)
		return response
	}
	read := func(response *httptest.ResponseRecorder) repository.CustomerReturn {
		t.Helper()
		var payload struct{ Return repository.CustomerReturn }
		if response.Code != http.StatusCreated || json.Unmarshal(response.Body.Bytes(), &payload) != nil || payload.Return.ID == "" {
			t.Fatalf("create return HTTP %d: %s", response.Code, response.Body)
		}
		return payload.Return
	}
	key := uuid.NewString()
	body := fmt.Sprintf(`{"reason":"کالا آسیب‌دیده است","items":[{"order_item_id":%q,"qty":1},{"order_item_id":%q,"qty":1}]}`, itemID, otherItemID)
	reorderedBody := fmt.Sprintf(`{"reason":" کالا آسیب‌دیده است ","items":[{"orderItemId":%q,"qty":1},{"orderItemId":%q,"qty":1}]}`, otherItemID, itemID)
	responses := make(chan *httptest.ResponseRecorder, 2)
	go func() { responses <- file(buyer, orderID, key, body) }()
	go func() { responses <- file(buyer, orderNumber, key, reorderedBody) }()
	first := read(<-responses)
	replay := read(<-responses)
	if replay.ID != first.ID {
		t.Fatalf("the same submission created two returns: %s and %s", first.ID, replay.ID)
	}
	if response := file(buyer, orderID, key, strings.Replace(body, `"qty":1`, `"qty":2`, 1)); response.Code != http.StatusConflict {
		t.Fatalf("changed quantity HTTP %d, want 409: %s", response.Code, response.Body)
	}
	if response := file(uuid.NewString(), orderID, key, body); response.Code != http.StatusNotFound {
		t.Fatalf("other buyer HTTP %d, want 404: %s", response.Code, response.Body)
	}
	if next := read(file(buyer, orderID, uuid.NewString(), body)); next.ID == first.ID {
		t.Fatal("a separate submission received the first return")
	}
	if legacy := read(file(buyer, orderID, "", body)); legacy.ID == first.ID {
		t.Fatal("a submission without a key received the first return")
	}
	if _, err := db.Exec(`UPDATE orders SET return_window_ends_at=NOW()-INTERVAL '1 hour' WHERE id=$1`, orderID); err != nil {
		t.Fatal(err)
	}
	if late := read(file(buyer, orderID, key, body)); late.ID != first.ID {
		t.Fatal("a retry after the return deadline did not recover the original return")
	}
	if response := file(buyer, orderID, uuid.NewString(), body); response.Code != http.StatusBadRequest {
		t.Fatalf("new filing after deadline HTTP %d, want 400: %s", response.Code, response.Body)
	}
}
