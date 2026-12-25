package repository

import (
	"context"
	"database/sql"
	"errors"
	"strings"
	"time"
	"unicode/utf8"
)

// Customer withdrawal errors are deliberately narrow so HTTP callers can map
// business conflicts without exposing database details.
var (
	ErrCustomerWithdrawalNotFound         = errors.New("customer withdrawal not found")
	ErrCustomerWithdrawalState            = errors.New("customer withdrawal is not approved")
	ErrCustomerWithdrawalHold             = errors.New("customer withdrawal hold is missing or insufficient")
	ErrCustomerWithdrawalTransferConflict = errors.New("customer withdrawal has a different transfer reference")
	ErrCustomerWithdrawalInvalidReference = errors.New("customer withdrawal transfer reference is invalid")
	ErrCustomerWithdrawalInvalidOperator  = errors.New("customer withdrawal operator is invalid")
)

// ConfirmCustomerWithdrawal atomically records a manual transfer for an
// approved customer withdrawal and consumes its wallet hold. It is the only
// paid transition: review approval intentionally does not touch the wallet.
//
// The request row is locked before the wallet row, matching the review path.
// A retry with the same transfer reference is a no-op; a different reference
// is rejected so a second bank transfer cannot be silently associated with the
// same withdrawal.
func (r *FinanceRepository) ConfirmCustomerWithdrawal(ctx context.Context, id, transferReference, operator string, transferDate *time.Time) error {
	if r == nil || r.db == nil {
		return errors.New("finance repository is not initialized")
	}
	id = strings.TrimSpace(id)
	transferReference = strings.TrimSpace(transferReference)
	operator = strings.TrimSpace(operator)
	if transferReference == "" || utf8.RuneCountInString(transferReference) > 100 {
		return ErrCustomerWithdrawalInvalidReference
	}
	if operator == "" || utf8.RuneCountInString(operator) > 100 {
		return ErrCustomerWithdrawalInvalidOperator
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var customerID string
	var amount int64
	var status string
	var existingReference sql.NullString
	err = tx.QueryRowContext(ctx, `
		SELECT customer_id::text, amount, status, transfer_reference
		FROM customer_withdrawal_requests
		WHERE id = $1
		FOR UPDATE`, id).Scan(&customerID, &amount, &status, &existingReference)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCustomerWithdrawalNotFound
	}
	if err != nil {
		return err
	}
	if status == "paid" {
		if existingReference.Valid && strings.TrimSpace(existingReference.String) == transferReference {
			// Idempotent replay: the first transaction already consumed the
			// hold. Do not rewrite audit timestamps or debit the wallet again.
			return tx.Commit()
		}
		return ErrCustomerWithdrawalTransferConflict
	}
	if status != "approved" {
		return ErrCustomerWithdrawalState
	}

	// The predicate makes the hold/balance invariant race-safe even if a
	// legacy writer bypasses the row lock. No rows means no wallet mutation.
	var remainingLocked int64
	err = tx.QueryRowContext(ctx, `
		UPDATE customer_wallets
		SET balance = balance - $1,
			locked_balance = locked_balance - $1,
			updated_at = NOW()
		WHERE customer_id = $2::uuid
		  AND balance >= $1
		  AND locked_balance >= $1
		RETURNING locked_balance`, amount, customerID).Scan(&remainingLocked)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCustomerWithdrawalHold
	}
	if err != nil {
		return err
	}

	var updated int64
	err = tx.QueryRowContext(ctx, `
		UPDATE customer_withdrawal_requests
		SET status = 'paid',
			transfer_reference = $1,
			transfer_date = COALESCE($2::timestamptz, transfer_date),
			transfer_confirmed_by = $3,
			transfer_confirmed_at = NOW(),
			updated_at = NOW()
		WHERE id = $4 AND status = 'approved'
		RETURNING 1`, transferReference, transferDate, operator, id).Scan(&updated)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrCustomerWithdrawalState
	}
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	return nil
}
