DROP INDEX IF EXISTS supplier_warehouses_one_default;
ALTER TABLE supplier_warehouses DROP COLUMN IF EXISTS is_default;
