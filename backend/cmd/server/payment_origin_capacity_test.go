package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
)

func TestPaymentAdmissionReservesTheRecordedWarehouse(t *testing.T) {
	db := opsHTTPDB(t)
	cache := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	f := supplierFlowSeed(t, db)
	ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: f.user, Role: "customer"})
	orders, catalog := repository.NewOrderRepository(db), repository.NewCatalogRepository(db)
	exec := func(statement string, args ...any) {
		t.Helper()
		if _, err := db.Exec(statement, args...); err != nil {
			t.Fatal(err)
		}
	}
	near := "stock-a-" + uuid.NewString()
	far := "stock-b-" + uuid.NewString()
	variant := uuid.NewString()
	exec(`INSERT INTO product_variants(id,product_id,spnc,inventory_mode,stock)
		VALUES($1,$2,$3,'legacy',0)`, variant, f.product, strings.ToUpper(variant[:8]))
	for i, warehouse := range []string{near, far} {
		exec(`INSERT INTO warehouses(id,name,tapin_province_id,tapin_city_id,province_name,city_name)
			VALUES($1,$1,1,1,'test','test')`, warehouse)
		exec(`INSERT INTO inventory_balances(id,product_id,supplier_id,owner_type,location_type,location_key,status,quantity,warehouse_id)
			VALUES($1,$2,$3,'supplier','warehouse',$4,'sellable',$5,$6)`, uuid.NewString(), f.product, f.supplier, "warehouse:"+warehouse, 1+i*3, warehouse)
	}
	quoteWarehouse := func() string {
		t.Helper()
		origins, err := repository.ResolveInventoryOrigins(ctx, db, f.product, variant, "warehouse", 1)
		if err != nil || len(origins) != 1 {
			t.Fatalf("available quoted origin: %+v, %v", origins, err)
		}
		return origins[0].WarehouseID
	}
	quotedOrder := func(warehouse, selection string) string {
		t.Helper()
		id, item := "origin-order-"+uuid.NewString()[:12], uuid.NewString()
		exec(`INSERT INTO orders(id,order_number,store_id,store_name,customer_user_id,total_amount,payable_amount,customer_full_name,
			customer_phone,customer_province,customer_city,customer_address,customer_postal_code,tracking_code,payment_expires_at,shipping_quote_id)
			VALUES($1,$1,'store-central','test',$2,2000,2000,'test','09123456789','test','test','test','1234512345',$1,NOW()+INTERVAL '3 minutes',$3)`,
			id, f.user, "test-quote-"+warehouse)
		exec(`INSERT INTO order_items(id,order_id,product_id,variant_id,quantity,wholesale_cost,platform_fee,seller_margin,final_unit_price)
			VALUES($1,$2,$3,NULLIF($4,'')::uuid,1,1000,0,1000,2000)`, item, id, f.product, selection)
		exec(`INSERT INTO order_item_origins(id,order_id,order_item_id,leg_index,origin_type,supplier_id,warehouse_id,origin_label,quantity)
			VALUES($1,$2,$3,0,'warehouse',$4,$5,$5,1)`, uuid.NewString(), id, item, f.supplier, warehouse)
		t.Cleanup(func() { _ = cache.ReleaseInventory(ctx, id, f.product, selection) })
		return id
	}
	token := func(id string) *httptest.ResponseRecorder {
		request := httptest.NewRequest(http.MethodPost, "/api/v1/payments/shaparak/token", strings.NewReader(fmt.Sprintf(`{"orderId":%q}`, id))).WithContext(ctx)
		response := httptest.NewRecorder()
		handleShaparakToken(response, request, ctx, orders, catalog, cache)
		return response
	}
	if got := quoteWarehouse(); got != near {
		t.Fatalf("first quote selected %q, want %q", got, near)
	}
	mixedSelections, err := resolveQuoteOrigins(ctx, db, []shippingQuoteLine{
		{ProductID: f.product, Quantity: 1, Fulfillment: "warehouse"},
		{ProductID: f.product, VariantID: variant, Quantity: 1, Fulfillment: "warehouse"},
	})
	if err != nil || len(mixedSelections) != 2 || mixedSelections[0].WarehouseID != near ||
		mixedSelections[1].WarehouseID != far || mixedSelections[1].VariantID != variant {
		t.Fatalf("shared legacy stock should use one unit per warehouse without changing the selections: %+v, %v", mixedSelections, err)
	}
	a, b := quotedOrder(near, ""), quotedOrder(near, variant)
	type result struct {
		id       string
		response *httptest.ResponseRecorder
	}
	responses := make(chan result, 2)
	go func() { responses <- result{a, token(a)} }()
	go func() { responses <- result{b, token(b)} }()
	first, second := <-responses, <-responses
	if first.response.Code != http.StatusOK {
		first, second = second, first
	}
	if first.response.Code != http.StatusOK || second.response.Code != http.StatusConflict ||
		!strings.Contains(second.response.Body.String(), "payment_origin_unavailable") {
		t.Fatalf("the same warehouse must admit one checkout: HTTP %d and %d (%s)", first.response.Code, second.response.Code, second.response.Body)
	}
	if rejected, err := orders.GetPaymentTransactionByOrderID(ctx, second.id); err != nil || rejected != nil {
		t.Fatalf("unavailable origin received a payment transaction: %v, %v", rejected, err)
	}
	if got := quoteWarehouse(); got != far {
		t.Fatalf("new quote chose %q, want the other warehouse %q", got, far)
	}
	if response := token(quotedOrder(far, variant)); response.Code != http.StatusOK {
		t.Fatalf("stock at the other warehouse was blocked: HTTP %d %s", response.Code, response.Body)
	}
	cancel := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/v1/orders/"+first.id+"/cancel", nil).WithContext(ctx)
	handleOrderCancel(cancel, request, ctx, first.id, orders, cache)
	if cancel.Code != http.StatusOK {
		t.Fatalf("cancel admitted order: HTTP %d %s", cancel.Code, cancel.Body)
	}
	if response := token(second.id); response.Code != http.StatusOK {
		t.Fatalf("the cancelled reservation blocked its warehouse: HTTP %d %s", response.Code, response.Body)
	}
	exec(`UPDATE orders SET payment_expires_at=NOW()-INTERVAL '1 second' WHERE id=$1`, second.id)
	if got := quoteWarehouse(); got != near {
		t.Fatalf("an expired payment window still blocked %q: quote chose %q", near, got)
	}
	exec(`UPDATE orders SET payment_expires_at=NOW()+INTERVAL '3 minutes' WHERE id=$1`, second.id)
	payment, err := orders.GetPaymentTransactionByOrderID(ctx, second.id)
	if err != nil || payment == nil {
		t.Fatalf("missing admitted payment: %v", err)
	}
	// A later warehouse correction must not make a confirmed order consume
	// another warehouse's stock or claim that an empty allocation was fulfilled.
	exec(`UPDATE inventory_balances SET quantity=0 WHERE product_id=$1 AND warehouse_id=$2`, f.product, near)
	if _, err := orders.MarkPaymentPaid(ctx, payment.GatewayToken, "local-test-receipt", ""); !errors.Is(err, repository.ErrInsufficientInventory) {
		t.Fatalf("payment accepted an empty recorded origin: %v", err)
	}
	var captured bool
	if err := db.QueryRow(`SELECT inventory_captured FROM orders WHERE id=$1`, second.id).Scan(&captured); err != nil || captured {
		t.Fatalf("an empty origin was marked captured: %v, %v", captured, err)
	}
	var otherStock int
	if err := db.QueryRow(`SELECT quantity FROM inventory_balances WHERE product_id=$1 AND warehouse_id=$2`, f.product, far).Scan(&otherStock); err != nil || otherStock != 4 {
		t.Fatalf("the other warehouse's inventory changed: %d, %v", otherStock, err)
	}
}
