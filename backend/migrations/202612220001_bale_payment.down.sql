DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM bale_payment_checkouts) THEN
        RAISE EXCEPTION 'Bale payment evidence must be retained';
    END IF;
END;
$$;

DROP TABLE bale_payment_checkouts;
