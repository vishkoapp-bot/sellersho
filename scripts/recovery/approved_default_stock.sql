-- psql -X -v approval_id=... -v expected_stock=... -f approved_default_stock.sql
-- Read-only unless explicitly run with -v apply=on. One approval per run.
-- No stock adjustment, re-review, notification or override of storefront visibility.
\set ON_ERROR_STOP on
\if :{?apply}
\else
  \set apply off
\endif
BEGIN ISOLATION LEVEL REPEATABLE READ;
\if :apply
  SET LOCAL lock_timeout='2s';
\else
  SET TRANSACTION READ ONLY;
\endif
SET LOCAL statement_timeout='6s';

-- Require a matching decision, movement and intact supplier lot from the
-- same transaction. Refuse any later decision, pending edit or stock change.
SELECT p.id AS product, v.id AS variant, v.stock AS quantity
FROM pending_approvals a
JOIN products p ON p.id=a.target_id AND p.supplier_id=a.requested_by
JOIN suppliers s ON s.id=p.supplier_id AND s.approval_status='approved'
JOIN supplier_warehouses w ON w.id=p.origin_supplier_warehouse_id AND w.supplier_id=s.id AND w.is_active
JOIN product_variants v ON v.product_id=p.id
JOIN product_external_sources pe ON pe.product_id=p.id AND pe.source='joymarket'
JOIN product_variant_external_sources ve ON ve.variant_id=v.id AND ve.source=pe.source
    AND ve.source_variant_id='product-'||pe.source_product_id
JOIN inventory_balances b ON b.product_id=p.id AND b.variant_id=v.id AND b.supplier_id=s.id
    AND b.owner_type='supplier' AND b.location_type='supplier' AND b.status='sellable'
    AND b.location_key='supplier-warehouse:'||w.id AND b.quantity=v.stock AND b.updated_at=a.reviewed_at
WHERE a.id=:'approval_id' AND a.entity_type='product_amendment' AND a.status='approved'
  AND a.requested_data->>'operation'='revision' AND coalesce(a.requested_data->>'reviewer','')<>''
  AND EXISTS (SELECT FROM jsonb_array_elements(a.requested_data->'changes'->'edits') e
      WHERE e->>'operation'='stock' AND coalesce(e->'changes'->>'variantId','')=''
        AND e->'changes'->>'new_stock'=v.stock::text)
  AND NOT EXISTS (SELECT FROM pending_approvals other WHERE other.target_id=p.id
      AND (other.status='pending' OR other.reviewed_at>a.reviewed_at))
  AND p.is_active AND p.stock=0 AND p.updated_at<=a.reviewed_at AND p.supplier_base_cost>0
  AND p.product_type='legacy' AND p.schema_version<2 AND p.fulfillment_method='supplier_direct'
  AND v.stock=:'expected_stock'::integer AND v.stock>0 AND v.is_default AND NOT v.is_active
  AND v.inventory_mode='tracked' AND v.variant_name='پیش‌فرض' AND v.attributes='{}'::jsonb
  AND v.selection='{}'::jsonb AND v.combination_key IS NULL AND v.supplier_base_cost IS NULL
  AND NOT EXISTS (SELECT FROM product_variants sibling WHERE sibling.product_id=p.id AND sibling.id<>v.id)
  AND NOT EXISTS (SELECT FROM inventory_balances x WHERE x.product_id=p.id AND x.id<>b.id AND x.quantity>0)
  AND EXISTS (SELECT FROM inventory_movements m WHERE m.product_id=p.id AND m.variant_id=v.id
      AND m.supplier_id=s.id AND m.reference_type='sku_stock_adjustment'
      AND m.created_at=a.reviewed_at AND m.metadata->>'requestedTotal'=v.stock::text)
  AND NOT EXISTS (SELECT FROM inventory_movements m WHERE m.product_id=p.id AND m.created_at>a.reviewed_at)
  AND NOT EXISTS (SELECT FROM audit_logs WHERE id='sku-fix-'||a.id)
\if :apply
  FOR UPDATE OF p,v,b,a,s,w
\endif
\g

\if :ROW_COUNT
  \if :apply
    -- Re-read the locked row within this snapshot, retaining the exact target.
    SELECT a.target_id AS product,v.id AS variant FROM pending_approvals a
      JOIN product_variants v ON v.product_id=a.target_id WHERE a.id=:'approval_id' \gset
    SELECT pg_advisory_xact_lock(hashtextextended('stock-reservation:'||:'product',0));
    UPDATE product_variants SET is_active=true WHERE id=:'variant' AND product_id=:'product' AND NOT is_active;
    -- With ON_ERROR_STOP, gset requires exactly one row or aborts before commit.
    SELECT p.stock AS projected
      FROM products p JOIN product_variants v ON v.product_id=p.id
      WHERE p.id=:'product' AND v.id=:'variant' AND v.is_active
        AND p.stock=v.stock AND v.stock=:'expected_stock'::integer \gset
    INSERT INTO audit_logs(id,operator,action,category,details)
    VALUES ('sku-fix-'||:'approval_id','recovery','approved_stock_activation','catalog',
      jsonb_build_object('approvalId',:'approval_id','productId',:'product','variantId',:'variant',
        'previousActive',false,'active',true,'stock',:projected)::text);
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
  \echo 'No matching unresolved approval. No changes.'
\endif
