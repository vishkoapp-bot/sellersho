CREATE OR REPLACE FUNCTION fin007_coupon_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 IF (OLD.id,OLD.store_id,OLD.code) IS DISTINCT FROM (NEW.id,NEW.store_id,NEW.code)
 AND EXISTS(SELECT 1 FROM order_coupon_reservations WHERE coupon_id=OLD.id) THEN RAISE EXCEPTION 'FIN007 immutable coupon identity' USING ERRCODE='55000'; END IF;
 IF OLD.used_count IS DISTINCT FROM NEW.used_count AND current_setting('sellersho.fin007_writer',true) IS DISTINCT FROM 'v1' THEN RAISE EXCEPTION 'FIN007-writer-required' USING ERRCODE='55000'; END IF;
 NEW.revision:=OLD.revision;
 IF (OLD.mode,OLD.value,OLD.starts_at,OLD.ends_at,OLD.is_active,OLD.max_uses) IS DISTINCT FROM (NEW.mode,NEW.value,NEW.starts_at,NEW.ends_at,NEW.is_active,NEW.max_uses) THEN NEW.revision:=OLD.revision+1; END IF;
 RETURN NEW;
END $$;

ALTER TABLE seller_discount_codes DROP COLUMN max_uses_per_user;
