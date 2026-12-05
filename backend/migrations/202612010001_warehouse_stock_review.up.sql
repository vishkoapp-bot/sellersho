-- Physical stock is checked separately from checkout and payment.
ALTER TABLE orders
    ADD COLUMN warehouse_stock_review VARCHAR(12) NOT NULL DEFAULT 'pending'
    CHECK (warehouse_stock_review IN ('pending', 'verified', 'shortage')),
    ADD COLUMN warehouse_carrier_tracking VARCHAR(50);

CREATE UNIQUE INDEX idx_warehouse_registered_tracking ON orders(warehouse_carrier_tracking)
    WHERE warehouse_carrier_tracking IS NOT NULL;
