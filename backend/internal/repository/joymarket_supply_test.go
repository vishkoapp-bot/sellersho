package repository

import (
	"context"
	"github.com/google/uuid"
	"testing"
	"time"
)

func TestJoyMarketCentralOrdersDoNotConsumePhysicalUnits(t *testing.T) {
	db, schema, other, _ := skuInventoryFixture(t)
	tx := skuTestTx(t, db, schema)
	defer tx.Rollback()
	ctx := context.Background()
	id := uuid.NewString()
	exec := func(s string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(s, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`CREATE TABLE product_external_sources(product_id text,source text);
 CREATE TABLE product_variant_external_sources(variant_id uuid,source text);
 CREATE TABLE store_variant_visibility(store_id text,product_id text,variant_id uuid,is_visible boolean);
 INSERT INTO suppliers(id) VALUES('sup-joymarket');
 INSERT INTO products(id,slug,spn_number,supplier_id,supplier_base_cost) VALUES('jm-73','joymarket-73',10031634,'sup-joymarket',500);
 INSERT INTO product_external_sources VALUES('jm-73','joymarket')`)
	exec(`INSERT INTO warehouses(id,is_active) VALUES($1,true)`, joyMarketWarehouse)
	exec(`INSERT INTO product_variants(id,product_id,stock,inventory_mode,spnc,supplier_base_cost) VALUES($1,'jm-73',0,'tracked','JMTST001',500)`, id)
	exec(`INSERT INTO product_variant_external_sources VALUES($1,'joymarket')`, id)
	var available bool
	if err := tx.QueryRow(`SELECT ` + catalogSellableStockPredicate + ` FROM products p CROSS JOIN (SELECT 'store'::text AS id) scope_store WHERE p.id='jm-73'`).Scan(&available); err != nil || !available {
		t.Fatalf("visibility %v %v", available, err)
	}
	for _, order := range []string{"one", "two"} {
		exec(`INSERT INTO orders(id,shipping_quote_id) VALUES($1,'quoted')`, order)
		exec(`INSERT INTO order_items(id,order_id,product_id,variant_id,quantity) VALUES($1,$2,'jm-73',$3,1000)`, uuid.NewString(), order, id)
		exec(`UPDATE order_item_origins SET origin_type='warehouse',supplier_id='sup-joymarket',warehouse_id=$1,supplier_warehouse_id=NULL WHERE order_id=$2`, joyMarketWarehouse, order)
		if err := checkPaymentOriginCapacity(ctx, tx, order); err != nil {
			t.Fatal(err)
		}
		for i := 0; i < 2; i++ {
			if ok, err := captureOrderInventoryTx(ctx, tx, order); !ok || err != nil {
				t.Fatalf("capture %s %v", order, err)
			}
		}
	}
	for i := 0; i < 2; i++ {
		if ok, err := restoreOrderInventoryTx(ctx, tx, "one"); !ok || err != nil {
			t.Fatalf("restore %v", err)
		}
	}
	var n, total, physical int
	if err := tx.QueryRow(`SELECT count(*),sum(restored_quantity),(select count(*) from inventory_balances where product_id='jm-73') FROM order_inventory_captures WHERE product_id='jm-73' AND allocations='[]'::jsonb AND variant_quantity=0`).Scan(&n, &total, &physical); err != nil || n != 2 || total != 1000 || physical != 0 {
		t.Fatalf("captured %d restored %d physical %d err %v", n, total, physical, err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	scoped := skuScopedDB(t, schema)
	plan, err := ResolveInventoryOrigins(ctx, scoped, "jm-73", id, "warehouse", 1000)
	if err != nil || len(plan) != 1 || plan[0].WarehouseID != joyMarketWarehouse || plan[0].Quantity != 1000 {
		t.Fatalf("plan %v %v", plan, err)
	}
	if err := NewCatalogRepository(scoped).ReserveInventoryHold(ctx, nil, "two", InventoryHoldRef{ProductID: "jm-73", VariantID: id}, 1000, time.Now().Add(time.Minute)); err != nil {
		t.Fatal(err)
	}
	if o, err := OnDemandOrigin(ctx, scoped, "jm-73", other); o.OnDemand || err != nil {
		t.Fatalf("foreign SKU %v %v", o, err)
	}
	for _, block := range []string{
		"UPDATE warehouses SET is_active=false",
		"UPDATE product_variants SET is_active=false",
		"UPDATE products SET supplier_base_cost=0",
		"UPDATE products SET spn_number=1",
		"UPDATE products SET fulfillment_method='supplier_direct'",
		"DELETE FROM product_variant_external_sources",
	} {
		guard := skuTestTx(t, db, schema)
		if _, err := guard.Exec(block); err != nil {
			t.Fatal(err)
		}
		o, err := OnDemandOrigin(ctx, guard, "jm-73", id)
		guard.Rollback()
		if err != nil || o.OnDemand {
			t.Fatalf("%s: %v %v", block, o, err)
		}
	}
}

func TestJoyMarketOrderLimits(t *testing.T) {
	max := 4
	for _, tc := range []struct {
		active, demand bool
		qty            int
		want           bool
	}{
		{true, true, 3, true}, {true, false, 3, false}, {false, true, 3, false}, {true, true, 1, false}, {true, true, 5, false},
	} {
		if (ValidateSKUOrder("tracked", tc.active, 0, 2, &max, tc.qty, tc.demand) == nil) != tc.want {
			t.Fatalf("%+v", tc)
		}
	}
}
