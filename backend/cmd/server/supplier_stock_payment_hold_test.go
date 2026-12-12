package main

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
	"github.com/redis/go-redis/v9"
)

func TestSupplierStockRespectsCheckoutReservations(t *testing.T) {
	db := opsHTTPDB(t)
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	f := supplierFlowSeed(t, db)
	ctx := context.Background()
	repo := repository.NewSupplierRepository(db).WithInventoryHolds(cache)
	product, sku := f.product+"-reserved", uuid.NewString()
	if err := repo.CreateDirectProduct(ctx, domain.Product{
		ID: product, Slug: product, Title: "Tracked product held by checkout", CategorySlug: "digital",
		SupplierID: f.supplier, SupplierBaseCost: 1000,
	}); err != nil {
		t.Fatal(err)
	}
	exec := func(statement string, args ...any) {
		t.Helper()
		if _, err := db.Exec(statement, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE products SET schema_version=2,product_type='variable',attribute_schema='{}'::jsonb,origin_supplier_warehouse_id=$2 WHERE id=$1`, product, f.warehouse)
	exec(`INSERT INTO product_variants(id,product_id,spnc,inventory_mode,stock) VALUES($1,$2,$3,'tracked',0)`, sku, product, strings.ToUpper(sku[:8]))
	h := NewSupplierHandlers(repo, auth.NewJWTService("stock-http-fixture"), false)
	adjust := func(amount int) *httptest.ResponseRecorder {
		body := fmt.Sprintf(`{"variantId":%q,"new_stock":%d,"reason":"تعداد شمارش‌شده"}`, sku, amount)
		req := httptest.NewRequest(http.MethodPut, "/api/v1/supplier/products/"+product+"/stock", strings.NewReader(body))
		req = req.WithContext(context.WithValue(context.WithValue(req.Context(), supplierIDKey, f.supplier), userClaimsKey, &auth.UserClaims{UserID: f.user}))
		response := httptest.NewRecorder()
		h.HandleUpdateStock(response, req)
		return response
	}
	readStockAdjustmentWire(t, adjust(5), 5, 5)

	orderID := "stock-reserved-" + uuid.NewString()[:12]
	exec(`INSERT INTO orders(id,order_number,store_id,store_name,customer_user_id,total_amount,payable_amount,customer_full_name,
		customer_phone,customer_province,customer_city,customer_address,customer_postal_code,tracking_code,payment_expires_at)
		VALUES($1,$1,'store-central','test',$2,8000,8000,'test','09123456789','test','test','test','1234512345',$1,NOW()+INTERVAL '3 minutes')`, orderID, f.user)
	itemID := uuid.NewString()
	exec(`INSERT INTO order_items(id,order_id,product_id,variant_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price)
		VALUES($1,$2,$3,$4,4,1000,0,1000,2000)`, itemID, orderID, product, sku)
	exec(`INSERT INTO order_item_origins(id,order_id,order_item_id,leg_index,origin_type,supplier_id,supplier_warehouse_id,origin_label,quantity)
		VALUES($1,$2,$3,0,'supplier',$4,$5,'test',4)`, uuid.NewString(), orderID, itemID, f.supplier, f.warehouse)
	t.Cleanup(func() { _ = cache.ReleaseInventory(ctx, orderID, product, sku) })

	paymentCache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	gate := &pauseInventoryHold{started: make(chan struct{}), continueHold: make(chan struct{})}
	paymentCache.Client.AddHook(gate)
	paymentCtx := context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "customer"})
	req := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token", strings.NewReader(fmt.Sprintf(`{"orderId":%q}`, orderID))).WithContext(paymentCtx)
	response := httptest.NewRecorder()
	paymentDone := make(chan struct{})
	go func() {
		defer close(paymentDone)
		handleShaparakToken(response, req, paymentCtx, repository.NewOrderRepository(db), repository.NewCatalogRepository(db), paymentCache)
	}()
	select {
	case <-gate.started:
	case <-paymentDone:
		t.Fatalf("checkout did not reach inventory reservation: HTTP %d: %s", response.Code, response.Body)
	case <-time.After(5 * time.Second):
		close(gate.continueHold)
		<-paymentDone
		t.Fatal("checkout did not reach the inventory reservation gate")
	}
	lockCtx, cancel := context.WithTimeout(ctx, 3*time.Second)
	var canWrite bool
	lockErr := db.QueryRowContext(lockCtx, `
		SELECT pg_try_advisory_xact_lock(hashtextextended('stock-reservation:' || $1::text, 0))
	`, product).Scan(&canWrite)
	cancel()
	close(gate.continueHold)
	<-paymentDone
	if lockErr != nil || canWrite {
		t.Errorf("supplier inventory can change between the stock read and hold creation: lock available=%v err=%v", canWrite, lockErr)
	}
	if response.Code != http.StatusOK {
		t.Fatalf("checkout HTTP %d: %s", response.Code, response.Body)
	}
	if held, err := cache.HasInventoryHold(ctx, orderID, product, sku, 4); err != nil || !held {
		t.Fatalf("checkout did not reserve the tracked variant: held=%v err=%v", held, err)
	}
	if result := adjust(3); result.Code != http.StatusConflict || !strings.Contains(result.Body.String(), "stock_below_held") {
		t.Fatalf("supplier could reduce stock below the live checkout reservation: HTTP %d: %s", result.Code, result.Body)
	}
	readStockAdjustmentWire(t, adjust(4), 4, 4)

	// Quantity metadata outlives the deadline, so an expired hold must stop protecting stock.
	if err := cache.Client.ZAdd(ctx, "inventory:holds:"+product+":"+sku, redis.Z{
		Member: orderID, Score: float64(time.Now().Add(-time.Second).UnixMilli()) / 1000,
	}).Err(); err != nil {
		t.Fatal(err)
	}
	readStockAdjustmentWire(t, adjust(3), 3, 3)
}

func TestLegacyStockEditPreservesReservationsAcrossProductAndVariantPools(t *testing.T) {
	db := opsHTTPDB(t)
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	f := supplierFlowSeed(t, db)
	ctx := context.Background()
	legacy, tracked := uuid.NewString(), uuid.NewString()
	for _, sku := range []struct{ id, mode string }{{legacy, "legacy"}, {tracked, "tracked"}} {
		if _, err := db.Exec(`INSERT INTO product_variants(id,product_id,spnc,inventory_mode,stock)
			VALUES($1,$2,$3,$4,0)`, sku.id, f.product, strings.ToUpper(sku.id[:8]), sku.mode); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := db.Exec(`INSERT INTO inventory_balances(id,product_id,supplier_id,variant_id,owner_type,location_type,
		location_key,status,quantity,supplier_warehouse_id)
		VALUES($1,$2,$3,$4,'supplier','supplier',$5,'sellable',8,$6)`, uuid.NewString(),
		f.product, f.supplier, tracked, "supplier-warehouse:"+f.warehouse, f.warehouse); err != nil {
		t.Fatal(err)
	}
	refs := []repository.InventoryHoldRef{{ProductID: f.product}, {ProductID: f.product, VariantID: legacy}}
	for _, ref := range refs {
		id := "stock-legacy-hold-" + uuid.NewString()
		if err := cache.HoldInventoryUntil(ctx, id, f.product, ref.VariantID, 7, 20, time.Now().Add(time.Minute)); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = cache.ReleaseInventory(ctx, id, ref.ProductID, ref.VariantID) })
	}
	h := NewSupplierHandlers(repository.NewSupplierRepository(db).WithInventoryHolds(cache), auth.NewJWTService("stock-http-fixture"), false)
	adjust := func(amount int) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPut, "/api/v1/supplier/products/"+f.product+"/stock",
			strings.NewReader(fmt.Sprintf(`{"new_stock":%d,"reason":"تعداد شمارش‌شده"}`, amount)))
		req = req.WithContext(context.WithValue(context.WithValue(req.Context(), supplierIDKey, f.supplier), userClaimsKey, &auth.UserClaims{UserID: f.user}))
		response := httptest.NewRecorder()
		h.HandleUpdateStock(response, req)
		return response
	}
	// Eight units belong to a tracked sibling. Reducing the total to 21
	// leaves only 13 in the shared legacy pool, against 14 reservations.
	if result := adjust(21); result.Code != http.StatusConflict || !strings.Contains(result.Body.String(), "stock_below_held") {
		t.Fatalf("legacy stock edit ignored reservations sharing its physical pool: HTTP %d: %s", result.Code, result.Body)
	}
	readStockAdjustmentWire(t, adjust(22), 22, 22)
}
