package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
)

func TestMultiPickupCheckoutAndDispatch(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	ctx := context.Background()
	const supplier = "sup-tapin"
	token, err := rp.supplierRepo.TapinCipher().EncryptToken("jwt fixture-second")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec(`INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name,tapin_province_id,tapin_city_id,tapin_shop_id,tapin_token_encrypted)
 VALUES('swh-second','sup-tapin','انبار دوم','قم','قم',2,2,'branch-two',$1)`, token); err != nil {
		t.Fatal(err)
	}
	seedShippingInventoryFixtureLot(t, rp.db, "p-tapin", supplier, "", "swh-tapin", 1)
	seedShippingInventoryFixtureLot(t, rp.db, "p-tapin", supplier, "", "swh-second", 2)
	items := `{"productId":"p-tapin","quantity":3}`
	req := tapinQuoteRequest(t, rp, items, tapinQuoteDestQom)
	var q tapinQuoteResponse
	if req.Code != 200 || json.Unmarshal(req.Body.Bytes(), &q) != nil || len(q.Legs) != 2 || q.Total != 61864+72111 || len(mock.calls("/check-price/")) != 2 {
		t.Fatalf("split quote %d %s", req.Code, req.Body.String())
	}
	body := `{"storeId":"central","paymentMethod":"cash","customerInfo":{"fullName":"مشتری تست","phone":"09120000000","province":"قم","city":"قم","address":"خیابان تست","postalCode":"3711111111"},"items":[` + items + `],"shippingQuoteId":"` + q.QuoteID + `"}`
	// A missing credential on the second leg invalidates the whole checkout.
	var originalToken string
	if err = rp.db.QueryRow("SELECT tapin_token_encrypted FROM supplier_warehouses WHERE id='swh-tapin'").Scan(&originalToken); err != nil {
		t.Fatal(err)
	}
	var initialLegs int
	if err = rp.db.QueryRow("SELECT COUNT(*) FROM order_shipping_legs").Scan(&initialLegs); err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec("UPDATE supplier_warehouses SET tapin_token_encrypted=NULL WHERE id='swh-tapin'"); err != nil {
		t.Fatal(err)
	}
	if rejected := tapinCreateOrder(t, rp, body); rejected.Code != 400 {
		t.Fatalf("unconfigured leg returned %d", rejected.Code)
	}
	assertNoPartialOrder := func() {
		t.Helper()
		var empty bool
		if err := rp.db.QueryRow(`SELECT NOT EXISTS(SELECT 1 FROM orders) AND NOT EXISTS(SELECT 1 FROM supplier_shipments) AND (SELECT COUNT(*) FROM order_shipping_legs)=$1`, initialLegs).Scan(&empty); err != nil || !empty {
			t.Fatal("incomplete order recorded", err)
		}
	}
	assertNoPartialOrder()
	if _, err = rp.db.Exec("UPDATE supplier_warehouses SET tapin_token_encrypted=$1 WHERE id='swh-tapin'", originalToken); err != nil {
		t.Fatal(err)
	}
	// Reject the second insert after the order and first parcel were written.
	if _, err = rp.db.Exec(`ALTER TABLE supplier_shipments ADD CONSTRAINT fail_second CHECK(supplier_warehouse_id <> 'swh-tapin')`); err != nil {
		t.Fatal(err)
	}
	if rejected := tapinCreateOrder(t, rp, body); rejected.Code < 400 {
		t.Fatal("partial shipment insert succeeded")
	}
	assertNoPartialOrder()
	if _, err = rp.db.Exec("ALTER TABLE supplier_shipments DROP CONSTRAINT fail_second"); err != nil {
		t.Fatal(err)
	}
	id := gap13OrderID(t, tapinCreateOrder(t, rp, body))
	if _, err = rp.db.Exec(`UPDATE orders SET payment_status='paid',status='processing' WHERE id=$1`, id); err != nil {
		t.Fatal(err)
	}
	var total int64
	if err = rp.db.QueryRow(`SELECT shipping_cost FROM orders WHERE id=$1`, id).Scan(&total); err != nil || total != q.Total {
		t.Fatal("wrong charge", total, err)
	}
	var ids []string
	for _, leg := range q.Legs {
		pickup := strings.TrimPrefix(leg.OriginID, "supplier-warehouse:")
		var parcel string
		if err = rp.db.QueryRow(`SELECT id FROM supplier_shipments WHERE order_id=$1 AND supplier_warehouse_id=$2 AND shipping_fare=$3`, id, pickup, leg.Fare).Scan(&parcel); err != nil {
			t.Fatal(err)
		}
		ids = append(ids, parcel)
		page, err := rp.shipmentRepo.GetSupplierOrderWorkPage(ctx, supplier, "all", "", pickup, repository.ListPageOptions{})
		if err != nil || len(page.Items) != 1 || page.Items[0].ID != parcel || len(page.Items[0].OriginWarehouses) != 1 {
			t.Fatal("pickup filter", err)
		}
	}
	lines, err := rp.shipmentRepo.ListSupplierFulfillmentLinesForShipments(ctx, supplier, ids)
	if err != nil || len(lines) != 2 || len(lines[ids[0]]) != 1 || len(lines[ids[1]]) != 1 || lines[ids[0]][0].Quantity != 2 || lines[ids[1]][0].Quantity != 1 {
		t.Fatal("incorrect package quantities", err)
	}
	if _, err := rp.db.Exec(`DROP TABLE IF EXISTS order_item_addons; CREATE TABLE order_item_addons(order_item_id text,title_snapshot text,owner_type_snapshot text,owner_supplier_id_snapshot text,fee_per_unit bigint,quantity int,created_at timestamptz)`); err != nil {
		t.Fatal(err)
	}
	if _, err := rp.db.Exec(`INSERT INTO order_item_addons(order_item_id,title_snapshot,owner_type_snapshot,owner_supplier_id_snapshot,fee_per_unit,quantity)
       SELECT id,'gift','supplier','sup-tapin',123,quantity FROM order_items WHERE order_id=$1`, id); err != nil {
		t.Fatal(err)
	}
	for i, parcel := range ids {
		a, err := rp.supplierRepo.GetSupplierOrderAddons(ctx, supplier, id, parcel)
		if err != nil || len(a) != 1 || a[0].Quantity != 2-i || a[0].Total != int64(2-i)*123 {
			t.Fatal("unscoped service", err)
		}
	}
	if err = rp.shipmentRepo.AcceptShipment(ctx, supplier, id, "actor"); err == nil {
		t.Fatal("ambiguous order was accepted")
	}
	send := func(parcel string) int {
		return submitPickupViaTapin(ctx, supplier, id, parcel, "tipax", "", "actor", rp.shipmentRepo, rp.orderRepo, rp.tapinRepo, true).Status
	}
	if send("") == 200 || send("foreign") == 200 || len(mock.calls("/register/")) != 0 {
		t.Fatal("ambiguous or foreign registration")
	}
	for i, parcel := range ids {
		if err := rp.shipmentRepo.AcceptShipment(ctx, supplier, parcel, "actor"); err != nil {
			t.Fatal(err)
		}
		if code := send(parcel); code != 200 {
			t.Fatalf("parcel %d registration: %d", i, code)
		}
		if send(parcel) == 200 || len(mock.calls("/register/")) != i+1 {
			t.Fatal("duplicate registration")
		}
		if err := rp.shipmentRepo.ConfirmHandover(ctx, supplier, parcel, "actor"); err != nil {
			t.Fatal(err)
		}
		var status string
		if err := rp.db.QueryRow("SELECT status FROM orders WHERE id=$1", id).Scan(&status); err != nil || (status == "shipped") != (i == 1) {
			t.Fatal("aggregate shipment transition", status, err)
		}
	}
	parcels, err := rp.shipmentRepo.OrderParcels(ctx, id, "", false)
	if err != nil || len(parcels) != 2 || parcels[0].Fare == nil || parcels[1].Fare == nil || parcels[0].TrackingNumber == nil || parcels[1].TrackingNumber == nil ||
		*parcels[0].TrackingNumber == *parcels[1].TrackingNumber || *parcels[0].Fare+*parcels[1].Fare != total {
		t.Fatal("incomplete tracking", err)
	}
	for i, p := range parcels {
		if _, err = rp.shipmentRepo.UpdateShipmentStatus(ctx, *p.TrackingNumber, "delivered"); err != nil {
			t.Fatal(err)
		}
		if err = rp.orderRepo.UpdateOrderStatusFromCarrier(ctx, id, "delivered"); err != nil && (i != 0 || err != sql.ErrNoRows) {
			t.Fatal(err)
		}
		var delivered bool
		if err = rp.db.QueryRow("SELECT status IN ('delivered','delivered_unconfirmed','delivered_confirmed') FROM orders WHERE id=$1", id).Scan(&delivered); err != nil || delivered != (i == 1) {
			t.Fatal("aggregate delivery", delivered, err)
		}
	}
	calls := mock.calls("/register/")
	if calls[0]["shop_id"] != "branch-two" || calls[1]["shop_id"] == "branch-two" || calls[0]["manual_id"] == calls[1]["manual_id"] {
		t.Fatal("parcel identity not isolated")
	}
}

func TestMultiPickupTrackingScope(t *testing.T) {
	rp := tapinTestSetup(t)
	ctx := context.Background()
	tapinSeedOrder(t, rp, "shared", "p-tapin", 1, 10000)
	const owner = "00000000-0000-4000-8000-000000000001"
	rp.db.SetMaxOpenConns(1)
	_, err := rp.db.Exec(`CREATE TEMP TABLE users(id uuid,is_active boolean);
 INSERT INTO users VALUES ('00000000-0000-4000-8000-000000000001', true);
 UPDATE suppliers SET owner_user_id=NULL;
 ALTER TABLE suppliers ALTER COLUMN owner_user_id TYPE uuid USING owner_user_id::uuid;
 CREATE TEMP TABLE supplier_members(supplier_id text,user_id uuid,is_active boolean,permissions jsonb);
 UPDATE suppliers SET owner_user_id='00000000-0000-4000-8000-000000000001' WHERE id='sup-tapin';
 INSERT INTO supplier_shipments(id,order_id,supplier_id,tracking_number,shipping_fare)
 VALUES ('foreign','shared','sup-plain','other-code',100),('sibling','shared','sup-tapin','own-code',200)`)
	if err != nil {
		t.Fatal(err)
	}
	all, err := rp.shipmentRepo.OrderParcels(ctx, "shared", "", false)
	if err != nil || len(all) != 3 {
		t.Fatal("missing authorized parcels", err)
	}
	own, err := rp.shipmentRepo.OrderParcels(ctx, "shared", owner, true)
	if err != nil || len(own) != 2 {
		t.Fatal("supplier scope", err)
	}
	const member = "00000000-0000-4000-8000-000000000002"
	if _, err := rp.db.Exec(`INSERT INTO supplier_members VALUES('sup-tapin',$1,true,'["orders.manage"]'),('sup-plain',$1,false,'["orders.manage"]')`, member); err != nil {
		t.Fatal(err)
	}
	managed, err := rp.shipmentRepo.OrderParcels(ctx, "shared", member, true)
	if err != nil || len(managed) != 2 {
		t.Fatal("managed shipments", err)
	}
	if _, err := rp.db.Exec("UPDATE suppliers SET approval_status='suspended' WHERE id='sup-tapin'"); err != nil {
		t.Fatal(err)
	}
	hidden, err := rp.shipmentRepo.OrderParcels(ctx, "shared", owner, true)
	if err != nil || len(hidden) != 0 {
		t.Fatal("suspended supplier visibility", err)
	}
	for _, parcel := range own {
		if parcel.TrackingNumber != nil && *parcel.TrackingNumber != "own-code" || parcel.Fare != nil && *parcel.Fare != 200 {
			t.Fatal("foreign tracking or fare exposed")
		}
	}
}

func TestMultiPickupLegacyMigration(t *testing.T) {
	rp := tapinTestSetup(t)
	exec := func(q string) {
		t.Helper()
		if _, err := rp.db.Exec(q); err != nil {
			t.Fatal(err)
		}
	}
	exec("ALTER TABLE supplier_shipments DROP COLUMN supplier_warehouse_id,DROP COLUMN shipping_fare")
	exec(`INSERT INTO supplier_warehouses(id,supplier_id,name,province_name,city_name) VALUES('other','sup-tapin','انبار دوم','قم','قم')`)
	for _, id := range []string{"open", "attempted", "tracked", "registered", "cancelled", "cancelled-order"} {
		tapinSeedOrder(t, rp, id, "p-tapin", 2, 10000)
	}
	exec(`UPDATE order_item_origins SET quantity=1;
 INSERT INTO order_item_origins(id,order_id,order_item_id,leg_index,origin_type,supplier_id,supplier_warehouse_id,origin_label,quantity)
 SELECT 'next-'||id,order_id,order_item_id,1,origin_type,supplier_id,'other','دوم',1 FROM order_item_origins;
 UPDATE supplier_shipments SET tracking_number='existing' WHERE order_id='tracked';
 UPDATE supplier_shipments SET tapin_register_attempted_at=now() WHERE order_id='attempted';
 UPDATE supplier_shipments SET tapin_registered_at=now() WHERE order_id='registered';
 UPDATE orders SET status='cancelled' WHERE id='cancelled-order';
 UPDATE supplier_shipments SET status='cancelled' WHERE order_id='cancelled';
 INSERT INTO supplier_shipment_audit_logs(id,shipment_id,action) VALUES('previous','ship-open','accepted')`)
	file := "../../migrations/202612300002_supplier_pickup_parcels"
	up, err := os.ReadFile(file + ".up.sql")
	if err != nil {
		t.Fatal(err)
	}
	exec(string(up))
	var ok bool
	if err = rp.db.QueryRow(`SELECT count(*)=7 AND count(DISTINCT supplier_warehouse_id)=2 AND count(*) FILTER(WHERE order_id='open')=2 AND count(*) FILTER(WHERE split_from_shipment_id='ship-open')=1 AND count(shipping_fare)=0 AND EXISTS(SELECT 1 FROM supplier_shipment_audit_logs WHERE id='previous') AND (SELECT SUM(payable_amount) FROM orders)=120000 FROM supplier_shipments`).Scan(&ok); err != nil || !ok {
		t.Fatal("migration eligibility / history", err)
	}
	down, err := os.ReadFile(file + ".down.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err = rp.db.Exec(string(down)); err == nil {
		t.Fatal("destructive rollback allowed")
	}
}

func TestMultiPickupCentralAccountAndNoFallback(t *testing.T) {
	rp := tapinTestSetup(t)
	mock := newTapinMock(t)
	configureCentralPickup(t, rp.db, rp.supplierRepo.TapinCipher())
	// A partial managed pair must not silently borrow the database token.
	t.Setenv("TAPIN_PLATFORM_SHOP_ID", "central-fixture")
	request := func() int {
		return tapinQuoteRequest(t, rp, `{"productId":"p-central","quantity":1}`, tapinQuoteDestQom).Code
	}
	if request() == 200 || len(mock.calls("/check-price/")) != 0 {
		t.Fatal("partial credential accepted")
	}
	t.Setenv("TAPIN_PLATFORM_TOKEN", "jwt fixture-central")
	if _, err := rp.db.Exec(`UPDATE platform_settings SET tapin_platform_shop_id=NULL,tapin_platform_token=NULL`); err != nil {
		t.Fatal(err)
	}
	if request() != 200 || len(mock.calls("/check-price/")) != 1 {
		t.Fatal("managed pair unavailable")
	}
	t.Setenv("TAPIN_PLATFORM_TOKEN", "")
	t.Setenv("TAPIN_PLATFORM_SHOP_ID", "")
	if request() == 200 {
		t.Fatal("unconfigured platform used stale quote or formula")
	}
	configureCentralPickup(t, rp.db, rp.supplierRepo.TapinCipher())
	if _, err := rp.db.Exec(`UPDATE warehouses SET tapin_city_id=0`); err != nil {
		t.Fatal(err)
	}
	if request() == 200 {
		t.Fatal("unmapped central pickup accepted")
	}
}
