-- Seek the first matching row per brand rather than sorting every category.
CREATE INDEX dk_category_brands_lookup_idx
    ON dk_category_brands (dk_brand_id, title_fa, category_id);

-- The public featured page needs ascending id for ties. The older descending
-- id index cannot supply that order or the COALESCE used in the cursor.
CREATE INDEX products_public_featured_idx
    ON products ((COALESCE(is_featured, FALSE)) DESC, created_at DESC, id ASC)
    INCLUDE (supplier_id) WHERE is_active;
