package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
)

func TestPaymentTokenHTTPRefusesUnimplementedOnlinePayment(t *testing.T) {
	for _, mode := range []struct{ environment, gateway string }{
		{"production", "real"},
		{"production", "mock"},
		{"staging", "mock"},
		{"", "mock"},
		{"development", "real"},
	} {
		t.Run(mode.environment+"/"+mode.gateway, func(t *testing.T) {
			ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: uuid.NewString(), Role: "customer"})
			req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token", strings.NewReader(`{"orderId":"unused"}`)).WithContext(ctx)
			response := httptest.NewRecorder()
			HandleShaparakTokenHTTP(response, req, mode.environment, mode.gateway, nil, nil, nil)
			if response.Code != http.StatusServiceUnavailable || !strings.Contains(response.Body.String(), "online_payment_unavailable") ||
				strings.Contains(response.Body.String(), "paymentUrl") {
				t.Fatalf("disabled payment reached token issuance: HTTP %d: %s", response.Code, response.Body)
			}
		})
	}
}

func TestClosedPaymentAttemptDoesNotReturnATokenOrRenewInventory(t *testing.T) {
	db := opsHTTPDB(t)
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	orderID, product := jobPaymentFixture(t, db)
	buyer := uuid.NewString()
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: buyer, Role: "customer"})
	orders, catalog := repository.NewOrderRepository(db), repository.NewCatalogRepository(db)
	expiredToken := "closed-" + uuid.NewString()
	for _, item := range []struct {
		sql  string
		args []any
	}{
		{`INSERT INTO users(id,mobile,full_name) VALUES($1,$2,'test buyer')`, []any{buyer, buyer[:8] + buyer[9:13]}},
		{`UPDATE orders SET customer_user_id=$2,status='pending',payment_status='failed',payment_expires_at=NOW()+INTERVAL '3 minutes' WHERE id=$1`, []any{orderID, buyer}},
		{`INSERT INTO payment_transactions(id,order_id,order_number,gateway_token,amount,status)
			VALUES($1,$2,$2,$3,2000,'failed')`, []any{uuid.NewString(), orderID, expiredToken}},
	} {
		if _, err := db.Exec(item.sql, item.args...); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { _ = cache.ReleaseInventory(ctx, orderID, product, "") })
	for attempt := 0; attempt < 2; attempt++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token",
			strings.NewReader(fmt.Sprintf(`{"orderId":%q}`, orderID))).WithContext(ctx)
		response := httptest.NewRecorder()
		HandleShaparakTokenHTTP(response, req, "test", "mock", orders, catalog, cache)
		if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "payment_attempt_closed") ||
			strings.Contains(response.Body.String(), "paymentUrl") {
			t.Errorf("closed payment was presented as payable: HTTP %d", response.Code)
		}
	}
	if held, err := cache.HasInventoryHold(ctx, orderID, product, "", 1); err != nil || held {
		t.Fatalf("closed payment renewed the inventory reservation: held=%v, %v", held, err)
	}
	if err := orders.CreatePaymentTransaction(ctx, repository.PaymentTransaction{
		ID: uuid.NewString(), OrderID: orderID, OrderNumber: orderID, GatewayToken: uuid.NewString(), Amount: 2000,
	}); !errors.Is(err, repository.ErrPaymentAttemptClosed) {
		t.Fatalf("closed order was able to create another payment: %v", err)
	}
	request := httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+orderID+"/cancel", nil).WithContext(ctx)
	response := httptest.NewRecorder()
	handleOrderCancel(response, request, ctx, orderID, orders, cache)
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"status":"cancelled"`) {
		t.Fatalf("a failed payment prevented order cancellation: HTTP %d: %s", response.Code, response.Body)
	}
}

func TestPaymentFailureDuringReservationDoesNotReturnAToken(t *testing.T) {
	db := opsHTTPDB(t)
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	orderID, product := jobPaymentFixture(t, db)
	ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{Role: "admin"}), 10*time.Second)
	defer cancel()
	orders, catalog := repository.NewOrderRepository(db), repository.NewCatalogRepository(db)
	token := "pending-" + uuid.NewString()
	if err := orders.CreatePaymentTransaction(ctx, repository.PaymentTransaction{
		ID: uuid.NewString(), OrderID: orderID, OrderNumber: orderID, GatewayToken: token, Amount: 2000,
	}); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cache.ReleaseInventory(context.Background(), orderID, product, "") })
	hook := &pauseInventoryHold{started: make(chan struct{}), continueHold: make(chan struct{})}
	resume := sync.OnceFunc(func() { close(hook.continueHold) })
	defer resume()
	cache.Client.AddHook(hook)
	responses := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token",
			strings.NewReader(fmt.Sprintf(`{"orderId":%q}`, orderID))).WithContext(ctx)
		response := httptest.NewRecorder()
		HandleShaparakTokenHTTP(response, req, "test", "mock", orders, catalog, cache)
		responses <- response
	}()
	select {
	case <-hook.started:
	case response := <-responses:
		t.Fatalf("checkout did not reach inventory reservation: HTTP %d", response.Code)
	case <-ctx.Done():
		t.Fatal("inventory reservation did not start")
	}
	err := orders.RecordPaymentFailure(ctx, token)
	resume()
	if err != nil {
		t.Fatal(err)
	}
	select {
	case response := <-responses:
		if response.Code != http.StatusConflict || !strings.Contains(response.Body.String(), "payment_attempt_closed") {
			t.Fatalf("failure during reservation returned HTTP %d: %s", response.Code, response.Body)
		}
	case <-ctx.Done():
		t.Fatal("token issuance did not finish")
	}
	if held, err := cache.HasInventoryHold(ctx, orderID, product, "", 1); err != nil || held {
		t.Fatalf("inventory stayed reserved after payment failed: held=%v, %v", held, err)
	}
}
