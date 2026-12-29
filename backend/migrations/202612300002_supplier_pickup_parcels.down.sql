DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM supplier_shipments WHERE supplier_warehouse_id IS NOT NULL
               OR shipping_fare IS NOT NULL OR split_from_shipment_id IS NOT NULL) THEN
        RAISE EXCEPTION 'Refusing to discard recorded pickup assignments';
    END IF;
END $$;
DROP INDEX supplier_pickup_per_order;
ALTER TABLE supplier_shipments DROP COLUMN supplier_warehouse_id, DROP COLUMN shipping_fare, DROP COLUMN split_from_shipment_id;
