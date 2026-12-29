DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM supplier_warehouses WHERE tapin_shop_id IS NOT NULL OR tapin_token_encrypted IS NOT NULL) THEN
    RAISE EXCEPTION 'Warehouse Tapin connections exist; retain columns during application rollback';
  END IF;
END $$;
ALTER TABLE supplier_warehouses
  DROP COLUMN tapin_token_encrypted,
  DROP COLUMN tapin_shop_id;
