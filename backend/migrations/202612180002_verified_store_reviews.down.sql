-- Never drop reports, decision history, blocks or cross-store purchase links
-- on a live rollback. The previous application can read the expanded schema.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM product_reviews WHERE verified_at IS NOT NULL)
       OR EXISTS (SELECT 1 FROM product_review_reports)
       OR EXISTS (SELECT 1 FROM product_review_blocks)
       OR EXISTS (SELECT 1 FROM product_review_decisions) THEN
        RAISE EXCEPTION 'archive verified review data before reverting this migration';
    END IF;
END $$;
DROP TRIGGER product_reviews_verify ON product_reviews;
DROP FUNCTION guard_verified_store_review();
DROP VIEW published_product_reviews;
DROP FUNCTION verified_review_purchase_retained(TEXT,UUID,TEXT,UUID,TEXT);
DROP TABLE product_review_decisions, product_review_blocks, product_review_reports;
DROP INDEX product_reviews_legacy_product_user, product_reviews_store_product_buyer,
    product_reviews_store_feed, product_reviews_by_user, product_reviews_by_date;
-- Retain compatibility columns shared with the original order-linked schema.
ALTER TABLE product_reviews
    DROP CONSTRAINT product_reviews_status_check,
    DROP CONSTRAINT product_reviews_verified_link,
    DROP CONSTRAINT product_reviews_rejection_explained,
    DROP COLUMN store_id,
    DROP COLUMN verified_at,
    DROP COLUMN comment_fingerprint,
    ALTER COLUMN status SET DEFAULT 'published',
    ADD CONSTRAINT product_reviews_status_check CHECK (status IN ('published','hidden','deleted')) NOT VALID,
    ADD CONSTRAINT product_reviews_product_user_unique UNIQUE (product_id, user_id);
