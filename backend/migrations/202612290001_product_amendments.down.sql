-- Refuse rollback while any amendment history exists.
ALTER TABLE pending_approvals DROP CONSTRAINT IF EXISTS pending_approvals_entity_type_check;
ALTER TABLE pending_approvals ADD CONSTRAINT pending_approvals_entity_type_check
    CHECK (entity_type IN ('store_name', 'store_slug', 'custom_domain', 'proposed_product', 'payout', 'warranty_property', 'product_gallery_update', 'product_variant_create', 'product_variant_create_bulk', 'product_addon'));
