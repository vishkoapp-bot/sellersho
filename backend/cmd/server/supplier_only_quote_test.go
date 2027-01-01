package main

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
)

func TestSupplierOnlyTrackedPostCheckout(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	mock.setMode("/check-price/", "30129")
	const sku = "33333333-3333-3333-3333-333333333333"
	const item = `{"productId":"p-tapin","variantId":"` + sku + `","quantity":1}`
	exec := func(q string) {
		t.Helper()
		if _, err := rp.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec(`UPDATE products SET warehouse_name='swh-old',origin_supplier_warehouse_id='swh-tapin',fulfillment_method='warehouse',
 stock=111,weight_grams=35,length_mm=30,width_mm=30,height_mm=80 WHERE id='p-tapin';
 UPDATE product_variants SET stock=111,inventory_mode='tracked',weight_grams=NULL,length_mm=NULL,width_mm=NULL,height_mm=NULL WHERE product_id='p-tapin';
 UPDATE supplier_warehouses SET name='انبار قم' WHERE id='swh-tapin';
 UPDATE supplier_shipping_methods SET status='requested' WHERE owner_user_id='owner-tapin';
 UPDATE inventory_balances SET variant_id='` + sku + `',quantity=111 WHERE product_id='p-tapin' AND supplier_warehouse_id='swh-tapin' AND variant_id IS NULL`)
	t.Cleanup(func() {
		_, err := rp.db.Exec(`DELETE FROM inventory_balances WHERE product_id='p-tapin' AND variant_id='` + sku + `'`)
		if err != nil {
			t.Error(err)
		}
	})
	rec := tapinQuoteRequest(t, rp, item, tapinQuoteDestQom)
	if rec.Code != http.StatusConflict || len(mock.calls("/check-price/")) != 0 {
		t.Fatalf("unapproved route: %d %s", rec.Code, rec.Body.String())
	}
	for _, status := range []string{"requested", "enabled"} {
		exec(`UPDATE supplier_shipping_methods SET status='enabled' WHERE owner_user_id='owner-tapin' AND method='direct';
  UPDATE supplier_shipping_methods SET status='` + status + `' WHERE owner_user_id='owner-tapin' AND method='warehouse'`)
		rec = tapinQuoteRequest(t, rp, item, tapinQuoteDestQom)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), "انبار قم") {
			t.Fatalf("central %s quote: %d %s", status, rec.Code, rec.Body.String())
		}
	}
	var q tapinQuoteResponse
	if json.Unmarshal(rec.Body.Bytes(), &q) != nil || q.Total != 87063 || len(q.Legs) != 1 || q.Legs[0].OriginID != "supplier-warehouse:swh-tapin" {
		t.Fatal("wrong quote")
	}
	body := `{"storeId":"central","paymentMethod":"cash","customerInfo":{"fullName":"مشتری تست","phone":"09120000000","province":"قم","city":"قم","address":"خیابان تست","postalCode":"3711111111"},"items":[` + item + `],"shippingQuoteId":"` + q.QuoteID + `"}`
	orderID := gap13OrderID(t, tapinCreateOrder(t, rp, body))
	var routed bool
	if err := rp.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM orders o JOIN order_item_origins x ON x.order_id=o.id
 JOIN supplier_shipments s ON s.order_id=o.id AND s.supplier_warehouse_id=x.supplier_warehouse_id
 WHERE o.id=$1 AND o.fulfillment_method='supplier_direct' AND o.shipping_cost=$2 AND s.shipping_fare=$2
 AND x.origin_type='supplier' AND x.supplier_warehouse_id='swh-tapin')`, orderID, q.Total).Scan(&routed); err != nil || !routed {
		t.Fatalf("shipment route: %v %v", routed, err)
	}
	calls := mock.calls(postInquiry)
	if len(calls) != 3 {
		t.Fatalf("Post checks=%d", len(calls))
	}
	for _, call := range calls {
		if call["package_weight"] != float64(15) || call["products"].([]any)[0].(map[string]any)["weight"] != float64(35) {
			t.Fatal("wrong Post parcel minimum")
		}
	}
	rec = tapinQuoteRequest(t, rp, strings.Replace(item, `"quantity":1`, `"quantity":2`, 1), tapinQuoteDestQom)
	calls = mock.calls(postInquiry)
	if rec.Code != 200 || len(calls) != 4 || calls[3]["package_weight"] != float64(0) {
		t.Fatal("minimum must be per parcel, not per unit")
	}
}

func TestTapinPostLightRegistration(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	if _, e := rp.db.Exec(`UPDATE products SET weight_grams=35 WHERE id='p-tapin'`); e != nil {
		t.Fatal(e)
	}
	tapinSeedOrder(t, rp, "light-post", "p-tapin", 1, 2000000)
	out := submitShippingViaTapin(context.Background(), "sup-tapin", "light-post", "post", "", "actor-1", rp.shipmentRepo, rp.orderRepo, rp.tapinRepo)
	calls := mock.calls("/api/v2/public/order/post/register/")
	if out.Status != 200 || len(calls) != 1 || calls[0]["package_weight"] != float64(15) || calls[0]["products"].([]any)[0].(map[string]any)["weight"] != float64(35) {
		t.Fatalf("light Post registration %d", out.Status)
	}
}

func TestTapinWarehouseDisplayUsesOwnedStock(t *testing.T) {
	rp := tapinTestSetup(t)
	ctx := context.Background()
	for _, name := range []string{"انبار قم", "انبار دوم قم"} {
		if _, e := rp.db.Exec(`UPDATE products SET warehouse_name='swh-plain',origin_supplier_warehouse_id='swh-plain' WHERE id='p-tapin'`); e != nil {
			t.Fatal(e)
		}
		if _, e := rp.db.Exec(`UPDATE supplier_warehouses SET name=$1 WHERE id='swh-tapin'`, name); e != nil {
			t.Fatal(e)
		}
		byID, e := rp.catalogRepo.GetProductByID(ctx, "p-tapin")
		if e != nil || byID.WarehouseName != name {
			t.Fatalf("product label %v", e)
		}
		bySPN, e := rp.catalogRepo.GetProductBySpn(ctx, 50000101)
		if e != nil || bySPN.WarehouseName != name {
			t.Fatalf("SPN label %v", e)
		}
		list, e := rp.catalogRepo.GetProductsByIDs(ctx, []string{"p-tapin"})
		if e != nil || len(list) != 1 || list[0].WarehouseName != name {
			t.Fatalf("list label %v", e)
		}
	}
}

func TestSupplierOnlyWarehouseReferences(t *testing.T) {
	db := supplierFlowDB(t)
	ctx := context.Background()
	owner, other := supplierFlowSeed(t, db), supplierFlowSeed(t, db)
	repo := repository.NewSupplierRepository(db)
	id := newReviewPublicationProposal(t, db, owner.supplier, map[string]any{"title": "محصول نمونه", "supplierWarehouseId": owner.warehouse, "stock": 1.0, "supplierBaseCost": 2000.0, "fulfillmentMethod": "warehouse"})
	detail, err := repo.GetAdminFieldReview(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	row := detail["proposal"].(map[string]any)
	if row["supplierWarehouseId"] != owner.warehouse || row["supplierWarehouseName"] != "Audit source" {
		t.Fatal("review did not preserve identity and display name")
	}
	list, err := repository.NewAdminRepository(db).GetPendingApprovals(ctx, "pending")
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, a := range list {
		if a.ID == id {
			found = true
			if a.WarehouseNames[owner.warehouse] != "Audit source" || a.WarehouseNames[other.warehouse] != "" {
				t.Fatal("wrong approval warehouse scope")
			}
		}
	}
	if !found {
		t.Fatal("missing proposal")
	}
	products, err := repo.GetSupplierProducts(ctx, owner.supplier)
	if err != nil || len(products) != 1 || products[0].WarehouseName != "Audit source" {
		t.Fatalf("supplier label: %v", err)
	}
}

func TestSupplierOnlyKeepsCentralStockPriority(t *testing.T) {
	rp := tapinTestSetup(t)
	ctx := context.Background()
	seedShippingInventoryFixtureLot(t, rp.db, "p-tapin", "sup-tapin", "wh-central", "", 1)
	t.Cleanup(func() {
		if _, err := rp.db.Exec(`DELETE FROM inventory_balances WHERE product_id='p-tapin' AND warehouse_id='wh-central'`); err != nil {
			t.Error(err)
		}
	})
	line := shippingQuoteLine{ProductID: "p-tapin", SupplierID: "sup-tapin", Quantity: 1, Fulfillment: "warehouse", DirectEnabled: true}
	result, err := resolveQuoteOrigins(ctx, rp.db, []shippingQuoteLine{line})
	if err != nil || len(result) != 1 || result[0].WarehouseID != "wh-central" {
		t.Fatalf("central preference: %v %v", result, err)
	}
	line.Quantity = 2
	if _, err = resolveQuoteOrigins(ctx, rp.db, []shippingQuoteLine{line}); err == nil {
		t.Fatal("partial central stock must not bypass the selected method")
	}
}
