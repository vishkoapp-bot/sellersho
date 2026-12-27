-- Run on a disposable migrated database only, with psql ON_ERROR_STOP=1.
BEGIN;
SET LOCAL lock_timeout = '100ms';
SET LOCAL statement_timeout = '3s';
INSERT INTO orders(id,order_number,store_name,total_amount,payable_amount,customer_full_name,
                   customer_phone,customer_province,customer_city,customer_address,customer_postal_code,tracking_code)
VALUES ('tapin-fixture','tapin-fixture','demo',1000,1000,'demo','09000000000','demo','demo','demo','1234567890','tapin-fixture');

DO $$
BEGIN
    IF EXISTS (SELECT FROM order_tapin_parcels WHERE order_id='tapin-fixture') THEN
        RAISE EXCEPTION 'Unexpected backfill';
    END IF;
    INSERT INTO order_tapin_parcels(order_id,position,supplier_id,plan)
    VALUES ('tapin-fixture',0,'central','{"weight":1300}'), ('tapin-fixture',1,'second','{"weight":8000}');
    BEGIN
        INSERT INTO order_tapin_parcels VALUES ('tapin-fixture',1,'other','{}');
        RAISE EXCEPTION 'Duplicate accepted';
    EXCEPTION WHEN unique_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO order_tapin_parcels VALUES ('tapin-orphan',0,'central','{}');
        RAISE EXCEPTION 'Orphan accepted';
    EXCEPTION WHEN foreign_key_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO order_tapin_parcels VALUES ('tapin-fixture',-1,'central','{}');
        RAISE EXCEPTION 'Negative position accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    BEGIN
        INSERT INTO order_tapin_parcels VALUES ('tapin-fixture',2,'central','[]');
        RAISE EXCEPTION 'Non-object plan accepted';
    EXCEPTION WHEN check_violation THEN NULL;
    END;
    IF (SELECT count(*) FROM order_tapin_parcels WHERE order_id='tapin-fixture') <> 2 THEN
        RAISE EXCEPTION 'Parcel loss';
    END IF;
    DELETE FROM orders WHERE id='tapin-fixture';
    IF EXISTS (SELECT FROM order_tapin_parcels WHERE order_id='tapin-fixture') THEN
        RAISE EXCEPTION 'Missing cascade';
    END IF;
END $$;
ROLLBACK;
