-- Never copy the supplier's shared account to unrelated pickup locations.
ALTER TABLE supplier_warehouses
  ADD COLUMN tapin_shop_id TEXT,
  ADD COLUMN tapin_token_encrypted TEXT;
