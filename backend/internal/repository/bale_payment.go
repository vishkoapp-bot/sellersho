package repository

import (
	"context"
	"database/sql"
	"errors"
)

type BaleCheckout struct {
	ChargeID string
	PayerID  int64
}

func (r *OrderRepository) GetBaleCheckout(ctx context.Context, paymentID string) (BaleCheckout, error) {
	var checkout BaleCheckout
	err := r.db.QueryRowContext(ctx, `SELECT charge_id, payer_id FROM bale_payment_checkouts WHERE payment_id=$1`, paymentID).
		Scan(&checkout.ChargeID, &checkout.PayerID)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return checkout, err
}

// Allow only one provider charge at a time. A replacement must match the
// previous charge whose terminal failure was confirmed by the provider.
func (r *OrderRepository) ClaimBaleCheckout(ctx context.Context, payment PaymentTransaction, previous string, checkout BaleCheckout) (bool, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer tx.Rollback()

	var open bool
	err = tx.QueryRowContext(ctx, `
		SELECT (payment_status='pending' AND status IN ('pending','processing')
			AND NOT inventory_captured AND payment_expires_at>clock_timestamp()) IS TRUE
		FROM orders WHERE id=$1 FOR UPDATE
	`, payment.OrderID).Scan(&open)
	if err != nil || !open {
		return false, err
	}
	var pending bool
	if err := tx.QueryRowContext(ctx, `SELECT status='pending' FROM payment_transactions WHERE id=$1 FOR UPDATE`, payment.ID).Scan(&pending); err != nil || !pending {
		return false, err
	}

	var result sql.Result
	if previous == "" {
		result, err = tx.ExecContext(ctx, `
			INSERT INTO bale_payment_checkouts(payment_id,charge_id,payer_id) VALUES($1,$2,$3)
			ON CONFLICT DO NOTHING
		`, payment.ID, checkout.ChargeID, checkout.PayerID)
	} else {
		result, err = tx.ExecContext(ctx, `
			UPDATE bale_payment_checkouts SET charge_id=$2,payer_id=$3 WHERE payment_id=$1 AND charge_id=$4 AND success_received_at IS NULL
			AND NOT EXISTS (SELECT 1 FROM bale_payment_checkouts WHERE charge_id=$2 AND payment_id<>$1)
		`, payment.ID, checkout.ChargeID, checkout.PayerID, previous)
	}
	if err != nil {
		return false, err
	}
	count, err := result.RowsAffected()
	if err != nil || count != 1 {
		return false, err
	}
	return true, tx.Commit()
}

func (r *OrderRepository) QueueBaleSettlement(ctx context.Context, paymentID, chargeID string) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE bale_payment_checkouts SET success_received_at=NOW()
		WHERE payment_id=$1 AND charge_id=$2 AND success_received_at IS NULL
	`, paymentID, chargeID)
	return err
}

type BaleSettlement struct {
	PaymentID string
	Token     string
	ChargeID  string
	PayerID   int64
}

func (r *OrderRepository) NextBaleSettlement(ctx context.Context) (*BaleSettlement, error) {
	var s BaleSettlement
	err := r.db.QueryRowContext(ctx, `
		WITH candidate AS (
			SELECT payment_id FROM bale_payment_checkouts
			WHERE success_received_at IS NOT NULL AND settled_at IS NULL AND next_attempt_at<=NOW()
			ORDER BY next_attempt_at, payment_id LIMIT 1 FOR UPDATE SKIP LOCKED
		)
		UPDATE bale_payment_checkouts b SET next_attempt_at=NOW()+INTERVAL '20 seconds'
		FROM candidate c, payment_transactions p WHERE b.payment_id=c.payment_id AND p.id=c.payment_id
		RETURNING p.id,p.gateway_token,b.charge_id,b.payer_id
	`).Scan(&s.PaymentID, &s.Token, &s.ChargeID, &s.PayerID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return &s, err
}

func (r *OrderRepository) CompleteBaleSettlement(ctx context.Context, s BaleSettlement) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE bale_payment_checkouts SET settled_at=NOW() WHERE payment_id=$1 AND charge_id=$2
	`, s.PaymentID, s.ChargeID)
	return err
}
