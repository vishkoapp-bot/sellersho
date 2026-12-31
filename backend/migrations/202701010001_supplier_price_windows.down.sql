-- Retain live price history and policy decisions. An empty staging expansion can be removed.
DO $$
BEGIN
    IF EXISTS (SELECT FROM supplier_price_events) OR EXISTS (SELECT FROM supplier_price_windows) THEN
        RAISE EXCEPTION 'Retain supplier price decisions and rules when rolling back the application';
    END IF;
END $$;
DROP TABLE supplier_price_events;
DROP TABLE supplier_price_windows;
