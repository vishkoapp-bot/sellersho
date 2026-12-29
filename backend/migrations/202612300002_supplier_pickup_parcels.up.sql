-- One physical supplier pickup per shipment. shipping_fare is the checkout
-- fare in toman, distinct from the carrier's later registration send_price.
ALTER TABLE supplier_shipments
    ADD COLUMN supplier_warehouse_id text,
    ADD COLUMN shipping_fare bigint CHECK (shipping_fare >= 0),
    ADD COLUMN split_from_shipment_id text;

CREATE UNIQUE INDEX supplier_pickup_per_order
    ON supplier_shipments (order_id, supplier_id, supplier_warehouse_id)
    WHERE supplier_warehouse_id IS NOT NULL;

-- Only split a single untouched open shipment. Keep its ID, audit trail,
-- timestamps and customer total. Historical fares cannot be inferred.
DO $$
DECLARE
    old supplier_shipments%ROWTYPE;
    pickups text[];
    child_id text;
    i integer;
BEGIN
    FOR old IN
        SELECT s.* FROM supplier_shipments s JOIN orders o ON o.id=s.order_id
        WHERE s.status IN ('pending','processing') AND s.supplier_warehouse_id IS NULL
          AND o.status IN ('pending','processing')
          AND s.shipped_at IS NULL AND s.delivered_at IS NULL
          AND NULLIF(btrim(s.tracking_number),'') IS NULL AND NULLIF(btrim(s.carrier),'') IS NULL
          AND s.tapin_register_attempted_at IS NULL AND s.tapin_register_attempt IS NULL
          AND s.tapin_registered_at IS NULL AND s.tapin_service IS NULL
          AND s.tapin_last_status IS NULL AND s.send_price IS NULL
          AND NOT EXISTS (SELECT 1 FROM supplier_shipments other WHERE other.order_id=s.order_id
                          AND other.supplier_id=s.supplier_id AND other.id<>s.id)
        FOR UPDATE OF s
    LOOP
        SELECT array_agg(DISTINCT w.id::text ORDER BY w.id::text) INTO pickups
        FROM order_item_origins x
        LEFT JOIN supplier_warehouses w ON w.id=x.supplier_warehouse_id AND w.supplier_id=x.supplier_id
        WHERE x.order_id=old.order_id AND x.supplier_id=old.supplier_id AND x.origin_type='supplier'
        HAVING bool_and(w.id IS NOT NULL AND x.quantity>0);
        IF coalesce(cardinality(pickups),0)<2 THEN CONTINUE; END IF;
        UPDATE supplier_shipments SET supplier_warehouse_id=pickups[1], updated_at=now() WHERE id=old.id;
        INSERT INTO supplier_shipment_audit_logs(id,shipment_id,action)
            VALUES(uuid_generate_v4()::text,old.id,'split_by_pickup');
        FOR i IN 2..cardinality(pickups) LOOP
            child_id := 'ship-' || uuid_generate_v4()::text;
            INSERT INTO supplier_shipments(id,order_id,supplier_id,supplier_warehouse_id,split_from_shipment_id,
                shipping_address,customer_phone,customer_name,status,created_at,updated_at,dispatch_due_at)
            VALUES(child_id,old.order_id,old.supplier_id,pickups[i],old.id,old.shipping_address,
                   old.customer_phone,old.customer_name,old.status,old.created_at,now(),old.dispatch_due_at);
            INSERT INTO supplier_shipment_audit_logs(id,shipment_id,action)
                VALUES(uuid_generate_v4()::text,child_id,'split_from_pickup');
        END LOOP;
    END LOOP;
END $$;
