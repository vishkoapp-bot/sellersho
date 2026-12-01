package repository

import (
	"context"
	"database/sql"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestWarehouseOutboundRetriesPreserveRecordedWork(t *testing.T) {
	db, f, warehouse, bin, _ := inv06Placed(t, false, 1)
	order := inv06PaidOrder(t, db, f, warehouse, "")
	number := "outbound-" + uuid.NewString()[:12]
	opsExec(t, db, `UPDATE orders SET order_number=$2,status='processing',fulfillment_method='warehouse' WHERE id=$1`, order, number)
	opsExec(t, db, `UPDATE users SET warehouse_city=(SELECT city_name FROM warehouses WHERE id=$2), is_active=true, warehouse_city_confirmed=true WHERE id=$1`, f.user, warehouse)
	ctx := WithWarehouseStaffID(context.Background(), f.user)
	repo := NewWarehouseRepository(db)

	if err := repo.StartPickingOrder(ctx, order, f.user, true); !errors.Is(err, ErrShipmentState) {
		t.Fatalf("paid order bypassed physical stock verification: %v", err)
	}
	for i := 0; i < 2; i++ {
		if err := repo.ReviewOutboundStock(ctx, order, f.user, true); err != nil {
			t.Fatal(err)
		}
	}
	var reports int
	if err := db.QueryRow(`SELECT count(*) FROM audit_logs WHERE category='warehouse' AND action='inventory_shortage' AND details=$1`, order).Scan(&reports); err != nil || reports != 1 {
		t.Fatalf("stock shortage replay recorded %d reports: %v", reports, err)
	}
	if err := repo.StartPickingOrder(ctx, order, f.user, true); !errors.Is(err, ErrShipmentState) {
		t.Fatalf("unresolved stock shortage bypassed collection gate: %v", err)
	}
	if err := repo.ReviewOutboundStock(ctx, order, f.user, false); err != nil {
		t.Fatal(err)
	}
	for _, identifier := range []string{order, number} {
		if err := repo.StartPickingOrder(ctx, identifier, f.user, true); err != nil {
			t.Fatal(err)
		}
	}
	var count int
	if err := db.QueryRow(`SELECT count(*) FROM pick_tasks WHERE order_id=$1`, order).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Errorf("start retry created %d pick tasks, want 1", count)
	}
	for _, identifier := range []string{order, number} {
		if err := repo.CompletePickingOrder(ctx, identifier); err != nil {
			t.Errorf("complete retry should acknowledge the picked order: %v", err)
		}
	}
	dimensions := ParcelDimensions{LengthCm: 24, WidthCm: 19, HeightCm: 12}
	tracking, _, err := repo.PackOrderWithDimensions(ctx, order, 450, "Box 2", dimensions)
	if err != nil || tracking == "" {
		t.Fatalf("pack: tracking %q, err %v", tracking, err)
	}
	replayed, _, err := repo.PackOrderWithDimensions(ctx, number, 450, "Box 2", dimensions)
	if err != nil || replayed != tracking {
		t.Errorf("pack retry returned %q, %v, want %q", replayed, err, tracking)
	}
	if _, _, err := repo.PackOrder(ctx, number, 950, "Box 2"); !errors.Is(err, ErrShipmentState) {
		t.Errorf("pack retry with changed data should conflict, got %v", err)
	}
	var length, width, height int
	if err := db.QueryRow(`SELECT packaging_length_mm, packaging_width_mm, packaging_height_mm FROM orders WHERE id=$1`, order).Scan(&length, &width, &height); err != nil {
		t.Fatal(err)
	}
	if length != 240 || width != 190 || height != 120 {
		t.Errorf("stored package dimensions = %d × %d × %d mm, want 240 × 190 × 120 mm", length, width, height)
	}
	opsExec(t, db, `UPDATE orders SET fulfillment_method='mixed' WHERE id=$1`, order)
	direct := "direct-" + uuid.NewString()
	opsExec(t, db, `INSERT INTO supplier_shipments(id,order_id,supplier_id,shipping_address,customer_phone,customer_name)
		VALUES($1,$2,$3,'{}','09120000000','fixture')`, direct, order, f.supplier)
	selected, err := repo.GetReadyOutboundOrder(ctx, order, "packed")
	if err != nil || len(selected) != 1 || selected[0].ID != order || !selected[0].WaitingForSupplier {
		t.Fatalf("exact packed queue should report the pending direct leg, got %+v, %v", selected, err)
	}
	carrierTracking := "POST-" + number
	if err := repo.ShipOrderWithActor(ctx, order, "post", carrierTracking, f.user, true); !errors.Is(err, ErrShipmentState) {
		t.Fatalf("handover without issued carrier tracking: %v", err)
	}
	if err := repo.RegisterOutboundTracking(ctx, order, "post", carrierTracking); err != nil {
		t.Fatal(err)
	}
	var packagePreserved bool
	if err := db.QueryRow(`SELECT status='packed' AND tracking_code=$2 AND shipped_at IS NULL AND NULLIF(tracking_number,'') IS NULL
		AND warehouse_carrier_tracking=$3 FROM orders WHERE id=$1`, order, tracking, carrierTracking).Scan(&packagePreserved); err != nil || !packagePreserved {
		t.Fatalf("registration must preserve the package label and not dispatch the order: %v %v", packagePreserved, err)
	}
	if err := repo.ShipOrderWithActor(ctx, order, "post", carrierTracking, f.user, true); !errors.Is(err, ErrWarehousePendingSupplierDispatch) {
		t.Fatalf("handover while direct leg is pending: got %v", err)
	}
	opsExec(t, db, `UPDATE supplier_shipments SET status='shipped' WHERE id=$1`, direct)
	selected, err = repo.GetReadyOutboundOrder(ctx, order, "packed")
	if err != nil || len(selected) != 1 || selected[0].WaitingForSupplier {
		t.Fatalf("packed queue should report readiness after direct dispatch, got %+v, %v", selected, err)
	}
	opsExec(t, db, `UPDATE users SET warehouse_city='another city' WHERE id=$1`, f.user)
	selected, err = repo.GetReadyOutboundOrder(ctx, order, "packed")
	if err != nil || len(selected) != 0 {
		t.Fatalf("exact packed query leaked outside the city scope: %+v, %v", selected, err)
	}
	opsExec(t, db, `UPDATE users SET warehouse_city=(SELECT city_name FROM warehouses WHERE id=$2) WHERE id=$1`, f.user, warehouse)
	if err := repo.ShipOrderWithActor(ctx, order, "post", carrierTracking, f.user, true); err != nil {
		t.Fatal(err)
	}
	if err := repo.ShipOrderWithActor(ctx, number, "post", carrierTracking, f.user, true); err != nil {
		t.Errorf("ship retry should acknowledge handover with registered tracking: %v", err)
	}
	if err := repo.ShipOrderWithActor(ctx, number, "post", "changed", f.user, true); !errors.Is(err, ErrShipmentState) {
		t.Errorf("ship retry with changed tracking should conflict, got %v", err)
	}
	var carrierCode sql.NullString
	var packageCode string
	if err := db.QueryRow(`SELECT tracking_number, tracking_code FROM orders WHERE id=$1`, order).Scan(&carrierCode, &packageCode); err != nil {
		t.Fatal(err)
	}
	if !carrierCode.Valid || carrierCode.String != carrierTracking || packageCode != carrierTracking {
		t.Errorf("after handover, got carrier %v and public tracking %q, want %q", carrierCode, packageCode, carrierTracking)
	}
	if err := db.QueryRow(`SELECT count(*) FROM notification_outbox WHERE payload->>'order_id'=$1 AND payload->>'event' IN ('packed','shipped')`, order).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 2 {
		t.Errorf("pack and ship retries left %d notifications, want 2", count)
	}
	inv06AssertOccupancy(t, db, bin, 0, 0, 0)
}

func TestWarehouseManifestDispatchRetryKeepsFirstTimestamp(t *testing.T) {
	db := operationsDB(t)
	repo := NewWMSRepository(db)
	ctx := context.Background()
	id := "manifest-" + uuid.NewString()
	opsExec(t, db, `INSERT INTO shipping_manifests(id,carrier,driver_name) VALUES($1,'carrier','driver')`, id)
	if err := repo.DispatchManifest(ctx, id); err != nil {
		t.Fatal(err)
	}
	var first, retry time.Time
	if err := db.QueryRow(`SELECT dispatched_at FROM shipping_manifests WHERE id=$1`, id).Scan(&first); err != nil {
		t.Fatal(err)
	}
	if err := repo.DispatchManifest(ctx, id); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(`SELECT dispatched_at FROM shipping_manifests WHERE id=$1`, id).Scan(&retry); err != nil {
		t.Fatal(err)
	}
	if !retry.Equal(first) {
		t.Errorf("retry changed dispatch timestamp from %v to %v", first, retry)
	}
	if err := repo.DispatchManifest(ctx, "missing-"+uuid.NewString()); !errors.Is(err, sql.ErrNoRows) {
		t.Errorf("dispatch of missing manifest returned %v, want sql.ErrNoRows", err)
	}
}
