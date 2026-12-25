CREATE INDEX orders_job_payment_deadline_idx ON orders(payment_expires_at, id COLLATE "C")
  WHERE payment_status='pending' AND status IN ('pending','processing') AND NOT inventory_captured;

DROP INDEX IF EXISTS orders_job_unpaid_deadline_idx;
