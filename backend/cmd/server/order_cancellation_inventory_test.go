package main

import (
	"context"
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
	"github.com/redis/go-redis/v9"
)

func TestOrderCancellationReleasesInventoryAndClosesSupplierLeg(t *testing.T) {
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	rp := checkoutHTTPFixture(t)
	orderID := gap13OrderID(t, gap13CreateOrder(t, rp, checkoutBody(t, rp, "cancel-held-stock")))
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: gap13UserID, Role: "customer"})
	const product = "p-direct-both"
	var stock int
	if err := rp.db.QueryRow(`SELECT stock FROM products WHERE id=$1`, product).Scan(&stock); err != nil {
		t.Fatal(err)
	}
	if err := cache.HoldInventoryUntil(ctx, orderID, product, "", 1, stock, time.Now().Add(5*time.Minute)); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := cache.ReleaseOrderInventory(context.Background(), orderID, repository.InventoryHoldRef{ProductID: product}); err != nil {
			t.Error(err)
		}
	})
	for i := 0; i < 2; i++ {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+orderID+"/cancel", nil).WithContext(ctx)
		w := httptest.NewRecorder()
		handleOrderCancel(w, req, ctx, orderID, rp.orderRepo, cache)
		if w.Code != http.StatusOK {
			t.Fatalf("cancellation %d: HTTP %d %s", i+1, w.Code, w.Body)
		}
	}
	if held, err := cache.HasInventoryHold(ctx, orderID, product, "", 1); err != nil || held {
		t.Errorf("inventory reservation remained after cancellation: held=%v err=%v", held, err)
	}
	var status string
	var remainingStock int
	if err := rp.db.QueryRow(`SELECT (SELECT status FROM supplier_shipments WHERE order_id=$1), (SELECT stock FROM products WHERE id=$2)`, orderID, product).Scan(&status, &remainingStock); err != nil {
		t.Fatal(err)
	}
	if status != "cancelled" || remainingStock != stock {
		t.Fatalf("manual cancellation left supplier leg %q, stock %d want %d", status, remainingStock, stock)
	}
}

type pauseInventoryHold struct {
	once         sync.Once
	started      chan struct{}
	continueHold chan struct{}
}

func (h *pauseInventoryHold) DialHook(next redis.DialHook) redis.DialHook { return next }

func (h *pauseInventoryHold) ProcessPipelineHook(next redis.ProcessPipelineHook) redis.ProcessPipelineHook {
	return next
}

func (h *pauseInventoryHold) ProcessHook(next redis.ProcessHook) redis.ProcessHook {
	return func(ctx context.Context, cmd redis.Cmder) error {
		if cmd.Name() == "eval" {
			h.once.Do(func() {
				close(h.started)
				select {
				case <-h.continueHold:
				case <-ctx.Done():
				}
			})
		}
		return next(ctx, cmd)
	}
}

func TestOrderCancellationFencesAPaymentHoldCreatedAfterCommit(t *testing.T) {
	cacheURL := os.Getenv("SELLERSHO_TEST_REDIS_URL")
	cacheToken := os.Getenv("SELLERSHO_TEST_REDIS_TOKEN")
	cache := &repository.RedisClient{Client: testredis.Open(t, cacheURL, cacheToken)}
	pausedClient := testredis.Open(t, cacheURL, cacheToken)
	pausedCache := &repository.RedisClient{Client: pausedClient}
	hook := &pauseInventoryHold{started: make(chan struct{}), continueHold: make(chan struct{})}
	pausedClient.AddHook(hook)
	resume := sync.OnceFunc(func() { close(hook.continueHold) })
	defer resume()

	rp := checkoutHTTPFixture(t)
	orderID := gap13OrderID(t, gap13CreateOrder(t, rp, checkoutBody(t, rp, "cancel-race-with-payment")))
	claims := &auth.UserClaims{UserID: gap13UserID, Role: "customer"}
	ctx, cancel := context.WithTimeout(context.WithValue(context.Background(), userClaimsKey, claims), 10*time.Second)
	defer cancel()
	tokenResponse := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token", strings.NewReader(`{"orderId":"`+orderID+`"}`)).WithContext(ctx)
		w := httptest.NewRecorder()
		handleShaparakToken(w, req, ctx, rp.orderRepo, rp.catalogRepo, pausedCache)
		tokenResponse <- w
	}()
	select {
	case <-hook.started:
	case w := <-tokenResponse:
		t.Fatalf("payment did not reach inventory reservation: HTTP %d %s", w.Code, w.Body)
	case <-ctx.Done():
		t.Fatal("payment did not reach inventory reservation")
	}

	req := httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+orderID+"/cancel", nil).WithContext(ctx)
	w := httptest.NewRecorder()
	handleOrderCancel(w, req, ctx, orderID, rp.orderRepo, cache)
	if w.Code != http.StatusOK {
		t.Fatalf("cancellation while payment was paused: HTTP %d %s", w.Code, w.Body)
	}
	resume()
	select {
	case w := <-tokenResponse:
		if w.Code != http.StatusConflict || !strings.Contains(w.Body.String(), `"payment_expired"`) {
			t.Fatalf("cancelled order received a payment token: HTTP %d %s", w.Code, w.Body)
		}
	case <-ctx.Done():
		t.Fatal("payment did not complete after cancellation")
	}
	if held, err := cache.HasInventoryHold(ctx, orderID, "p-direct-both", "", 1); err != nil || held {
		t.Fatalf("late inventory reservation survived: held=%v err=%v", held, err)
	}
}
