DROP INDEX idx_warehouse_registered_tracking;
ALTER TABLE orders DROP COLUMN warehouse_carrier_tracking, DROP COLUMN warehouse_stock_review;
