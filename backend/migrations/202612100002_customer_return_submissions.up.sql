CREATE TABLE customer_return_submissions (
  order_id VARCHAR(50) NOT NULL,
  customer_id UUID NOT NULL REFERENCES users(id),
  submission_key VARCHAR(128) NOT NULL,
  request_hash BYTEA NOT NULL,
  return_id UUID NOT NULL UNIQUE REFERENCES customer_returns(id) ON DELETE CASCADE,
  PRIMARY KEY (order_id, customer_id, submission_key)
);
