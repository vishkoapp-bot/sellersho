CREATE TABLE telegram_registration_reports (
    capability_id uuid PRIMARY KEY,
    role text NOT NULL CHECK (role IN ('seller', 'supplier')),
    registered_at timestamptz NOT NULL DEFAULT now(),
    reported_at timestamptz
);

CREATE INDEX telegram_registration_reports_pending_idx
    ON telegram_registration_reports (registered_at, capability_id) WHERE reported_at IS NULL;
CREATE INDEX telegram_registration_reports_registered_idx
    ON telegram_registration_reports (registered_at);

CREATE FUNCTION queue_telegram_registration_report() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF (OLD.capability = 'seller' AND OLD.source_type IN ('store_ownership', 'legacy_role'))
           OR (OLD.capability = 'supplier' AND OLD.source_type IN ('supplier_registration', 'supplier_ownership', 'legacy_role')) THEN
            RETURN NEW;
        END IF;
    END IF;
    INSERT INTO telegram_registration_reports (capability_id, role)
    VALUES (NEW.id, NEW.capability) ON CONFLICT DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER telegram_registration_report_trigger
    AFTER INSERT OR UPDATE OF source_type ON user_capabilities FOR EACH ROW
    WHEN ((NEW.capability = 'seller' AND NEW.source_type = 'store_ownership')
       OR (NEW.capability = 'supplier' AND NEW.source_type = 'supplier_registration'))
    EXECUTE FUNCTION queue_telegram_registration_report();
