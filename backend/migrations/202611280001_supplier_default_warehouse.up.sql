ALTER TABLE supplier_warehouses ADD COLUMN is_default boolean NOT NULL DEFAULT false;
CREATE UNIQUE INDEX supplier_warehouses_one_default
    ON supplier_warehouses(supplier_id) WHERE is_default;
