DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM bale_payment_checkouts)
        OR EXISTS (SELECT 1 FROM payment_transactions WHERE length(rrn) > 30) THEN
        RAISE EXCEPTION 'Bale payment evidence must be retained';
    END IF;
END;
$$;

ALTER TABLE payment_transactions ALTER COLUMN rrn TYPE VARCHAR(30);
DROP TABLE bale_payment_checkouts;
