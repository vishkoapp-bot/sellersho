-- Historical installations have either the order-linked or the narrower
-- product/user table. Keep old rows unverified and out of store testimonials.
ALTER TABLE product_reviews
    ADD COLUMN IF NOT EXISTS order_id VARCHAR(50) REFERENCES orders(id),
    ADD COLUMN IF NOT EXISTS order_item_id UUID REFERENCES order_items(id),
    ADD COLUMN IF NOT EXISTS customer_id UUID REFERENCES users(id),
    ADD COLUMN IF NOT EXISTS customer_display_name VARCHAR(100) NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS body TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS moderated_by VARCHAR(100),
    ADD COLUMN IF NOT EXISTS moderated_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS moderation_reason TEXT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ADD COLUMN store_id VARCHAR(50) REFERENCES stores(id),
    ADD COLUMN verified_at TIMESTAMPTZ,
    ADD COLUMN comment_fingerprint TEXT,
    ALTER COLUMN status SET DEFAULT 'pending',
    DROP CONSTRAINT IF EXISTS product_reviews_status_check,
    DROP CONSTRAINT IF EXISTS product_reviews_product_user_unique,
    DROP CONSTRAINT IF EXISTS product_reviews_product_id_user_id_key;

ALTER TABLE product_reviews
    ADD CONSTRAINT product_reviews_status_check
        CHECK (status IN ('pending','published','rejected','hidden','deleted')) NOT VALID,
    ADD CONSTRAINT product_reviews_verified_link CHECK (
        (store_id IS NULL AND verified_at IS NULL) OR
        (store_id IS NOT NULL AND verified_at IS NOT NULL AND order_id IS NOT NULL
         AND order_item_id IS NOT NULL AND customer_id IS NOT NULL AND user_id IS NOT NULL
         AND user_id = customer_id::text AND comment IS NOT NULL AND body = comment
         AND char_length(comment) BETWEEN 5 AND 1000 AND comment_fingerprint IS NOT NULL)
    ),
    ADD CONSTRAINT product_reviews_rejection_explained
        CHECK (status <> 'rejected' OR NULLIF(BTRIM(moderation_reason),'') IS NOT NULL) NOT VALID;

CREATE UNIQUE INDEX product_reviews_legacy_product_user
    ON product_reviews(product_id, user_id) WHERE store_id IS NULL;
CREATE UNIQUE INDEX product_reviews_store_product_buyer
    ON product_reviews(store_id, product_id, user_id) WHERE store_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS product_reviews_order_item_id_key
    ON product_reviews(order_item_id) WHERE order_item_id IS NOT NULL;
CREATE INDEX product_reviews_store_feed ON product_reviews(store_id, status, created_at DESC, id DESC);
CREATE INDEX product_reviews_by_user ON product_reviews(user_id, created_at DESC);
CREATE INDEX product_reviews_by_date ON product_reviews(created_at DESC, id DESC);

CREATE TABLE product_review_reports (
    review_id TEXT NOT NULL REFERENCES product_reviews(id),
    reporter_id UUID NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 4 AND 400),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    resolved_by UUID REFERENCES users(id),
    resolution TEXT CHECK (resolution IN ('dismissed','hidden','deleted')),
    PRIMARY KEY (review_id, reporter_id),
    CHECK ((resolved_at IS NULL) = (resolution IS NULL) AND (resolved_by IS NULL) = (resolution IS NULL))
);
CREATE INDEX product_review_reports_by_user ON product_review_reports(reporter_id, created_at DESC);
CREATE INDEX product_review_reports_open ON product_review_reports(review_id, created_at DESC) WHERE resolved_at IS NULL;

-- Only review/report privileges are affected. Never deactivate a shopping account.
CREATE TABLE product_review_blocks (
    user_id UUID PRIMARY KEY REFERENCES users(id),
    blocked_by UUID NOT NULL REFERENCES users(id),
    reason TEXT NOT NULL CHECK (char_length(reason) BETWEEN 4 AND 400),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE product_review_decisions (
    id BIGSERIAL PRIMARY KEY,
    review_id TEXT NOT NULL REFERENCES product_reviews(id),
    actor_id UUID NOT NULL REFERENCES users(id),
    actor_role TEXT NOT NULL CHECK (actor_role IN ('seller','admin')),
    action TEXT NOT NULL CHECK (action IN ('published','rejected','hidden','deleted','dismissed','blocked','unblocked')),
    reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX product_review_decisions_history ON product_review_decisions(review_id, created_at DESC);

-- A wallet return does not change orders.status. Check retained units and
-- confirmed payment reversals independently, including after publication.
-- A refund of a duplicate payment does not reverse the actual purchase.
CREATE FUNCTION verified_review_purchase_retained(
    wanted_order TEXT, wanted_item UUID, wanted_product TEXT, wanted_user UUID, wanted_store TEXT
) RETURNS BOOLEAN LANGUAGE SQL STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM orders o
        JOIN order_items i ON i.order_id=o.id
        JOIN stores s ON s.id=o.store_id
        JOIN users u ON u.id=o.customer_user_id
        WHERE o.id=wanted_order AND i.id=wanted_item AND i.product_id=wanted_product
          AND o.customer_user_id=wanted_user AND o.store_id=wanted_store
          AND o.status='delivered_confirmed' AND o.payment_status='paid' AND o.payable_amount>0
          AND u.is_active AND s.status='active' AND s.owner_user_id IS DISTINCT FROM u.id
          AND i.quantity > (
              SELECT COALESCE(SUM(ri.qty),0) FROM customer_returns cr
              JOIN return_items ri ON ri.return_id=cr.id
              WHERE cr.order_id=o.id AND ri.order_item_id=i.id::text
                AND cr.status IN ('received','refunded','completed')
          )
          AND o.payable_amount > (
              SELECT COALESCE(SUM(f.amount_toman),0) FROM order_refund_obligations f
              WHERE f.order_id=o.id AND f.purpose<>'duplicate_payment'
                AND COALESCE((SELECT e.status FROM order_refund_events e
                              WHERE e.obligation_id=f.id ORDER BY e.event_no DESC LIMIT 1),f.status)='succeeded'
          )
    )
$$;

-- One visibility policy for public product pages, the historical API and
-- storefronts. Legacy reviews have no store attribution or verified badge.
CREATE VIEW published_product_reviews AS
SELECT r.id,r.product_id,r.store_id,r.user_id,r.customer_display_name,r.rating,
       r.comment,r.created_at,r.verified_at,r.order_id
FROM product_reviews r
WHERE r.status='published'
  AND NOT EXISTS (SELECT 1 FROM product_review_blocks b
                  WHERE b.user_id=r.customer_id OR b.user_id::text=r.user_id)
  AND (r.verified_at IS NULL OR verified_review_purchase_retained(
       r.order_id,r.order_item_id,r.product_id,r.customer_id,r.store_id));

-- Reject mismatched purchase evidence even if a future writer bypasses the
-- HTTP checks. A historical review cannot be converted into a verified one.
CREATE FUNCTION guard_verified_store_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='UPDATE' THEN
        IF (NEW.id, NEW.store_id, NEW.order_id, NEW.order_item_id, NEW.product_id, NEW.user_id,
            NEW.customer_id, NEW.customer_display_name, NEW.verified_at, NEW.created_at, NEW.rating,
            NEW.comment, NEW.body, NEW.comment_fingerprint)
           IS DISTINCT FROM
           (OLD.id, OLD.store_id, OLD.order_id, OLD.order_item_id, OLD.product_id, OLD.user_id,
            OLD.customer_id, OLD.customer_display_name, OLD.verified_at, OLD.created_at, OLD.rating,
            OLD.comment, OLD.body, OLD.comment_fingerprint)
           OR (OLD.status='deleted' AND NEW.status<>'deleted')
           OR (OLD.verified_at IS NULL AND OLD.status IN ('pending','rejected')
               AND NEW.status NOT IN ('pending','rejected','deleted')) THEN
            RAISE EXCEPTION 'immutable product review';
        END IF;
        IF NEW.status<>'published' OR OLD.status='published' OR NEW.verified_at IS NULL THEN
            RETURN NEW;
        END IF;
    ELSIF NEW.status='pending' AND NEW.verified_at IS NULL AND NEW.store_id IS NULL
          AND NEW.customer_id IS NULL AND NEW.order_id IS NULL AND NEW.order_item_id IS NULL THEN
        -- During a rolling release the previous binary can still submit its
        -- five-column INSERT. Quarantine it permanently. It cannot be approved,
        -- linked to a store, included in its feed, or counted in its rating.
        RETURN NEW;
    ELSIF NEW.status <> 'pending' OR NEW.verified_at IS NULL THEN
        RAISE EXCEPTION 'new reviews must be verified and pending';
    END IF;
    IF NOT verified_review_purchase_retained(NEW.order_id,NEW.order_item_id,NEW.product_id,NEW.customer_id,NEW.store_id)
       OR EXISTS (SELECT 1 FROM product_review_blocks b WHERE b.user_id=NEW.customer_id) THEN
        RAISE EXCEPTION 'verified delivered purchase required';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER product_reviews_verify BEFORE INSERT OR UPDATE ON product_reviews
    FOR EACH ROW EXECUTE FUNCTION guard_verified_store_review();
