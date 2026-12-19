LOCK TABLE stores IN SHARE ROW EXCLUSIVE MODE;

CREATE TABLE store_addresses (
    slug varchar(100) PRIMARY KEY,
    store_id varchar(50) NOT NULL REFERENCES stores(id) ON DELETE CASCADE
);

CREATE INDEX idx_store_addresses_store_id ON store_addresses (store_id);

INSERT INTO store_addresses (slug, store_id)
SELECT lower(slug), id FROM stores;

CREATE FUNCTION reserve_store_address() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO store_addresses (slug, store_id)
    VALUES (lower(NEW.slug), NEW.id)
    ON CONFLICT (slug) DO UPDATE SET store_id = EXCLUDED.store_id
    WHERE store_addresses.store_id = EXCLUDED.store_id;

    IF NOT FOUND THEN
        RAISE unique_violation USING
            MESSAGE = 'store address is already assigned',
            CONSTRAINT = 'store_addresses_pkey';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER reserve_store_address
AFTER INSERT OR UPDATE OF slug ON stores
FOR EACH ROW EXECUTE FUNCTION reserve_store_address();
