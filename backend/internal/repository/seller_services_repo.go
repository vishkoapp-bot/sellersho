package repository

import (
	"context"
	"database/sql"
	"time"
)

// PurchaseSellerService serializes wallet debits with payouts on the store row.
// The server chooses the price and entitlement; client prices are never accepted.
// SMS credit packs (sms_500/sms_2000) are NOT sold: there is no sending path
// yet, so the purchase is rejected before any wallet debit, purchase-history
// write, or smsCredits grant. The smsCredits column itself is untouched.
type SellerServiceAcknowledgment struct {
	ID            string    `json:"id"`
	ActivePlanID  string    `json:"activePlanId"`
	PlanExpiresAt time.Time `json:"planExpiresAt"`
	Amount        int64     `json:"amount"`
	DurationDays  int       `json:"durationDays"`
	Trial         bool      `json:"trial,omitempty"`
	Revision      int64     `json:"revision,omitempty"`
}

func (r *FinanceRepository) PurchaseSellerService(ctx context.Context, ownerID, storeID, service string, keys ...string) error {
	_, err := r.PurchaseSellerServiceAcknowledgment(ctx, ownerID, storeID, service, keys...)
	return err
}
func (r *FinanceRepository) PurchaseSellerServiceAcknowledgment(ctx context.Context, ownerID, storeID, service string, clientKeys ...string) (*SellerServiceAcknowledgment, error) {
	return r.PurchaseQuotedSellerPlan(ctx, ownerID, storeID, service, nil, clientKeys...)
}

// A quote is a precondition, never the source of a wallet debit. It protects
// a free signup against charging a later tab that also displayed zero.
type SellerPlanQuote struct {
	Revision    int64 `json:"revision"`
	ListedPrice int64 `json:"listedPrice"`
	Amount      int64 `json:"amount"`
}

func (r *FinanceRepository) PurchaseQuotedSellerPlan(ctx context.Context, ownerID, storeID, service string, quote *SellerPlanQuote, clientKeys ...string) (*SellerServiceAcknowledgment, error) {
	fingerprint := []interface{}{ownerID, service}
	if quote != nil {
		fingerprint = append(fingerprint, quote)
	}
	command, err := newFinanceCommand(FinancialAccount{Type: "seller", ID: storeID}, "purchase-service-v1", clientKeys, fingerprint)
	if err != nil {
		return nil, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	if err := lockSellerProfile(ctx, tx, ownerID); err != nil {
		return nil, err
	}
	var accountLocks TransactionLockSet
	if err := LockAccountsTx(ctx, tx, &accountLocks, FinancialAccount{Type: "seller", ID: storeID}); err != nil {
		return nil, err
	}
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM stores WHERE id=$1 AND owner_user_id=$2 AND owner_type='dropshipper'`, storeID, ownerID).Scan(&status); err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrStoreForbidden
		}
		return nil, err
	}
	var acknowledgment SellerServiceAcknowledgment
	if replay, err := command.replayTx(ctx, tx, &acknowledgment); err != nil {
		return nil, err
	} else if replay {
		if acknowledgment.ID != storeID || acknowledgment.Amount < 0 || (acknowledgment.Amount == 0 && !acknowledgment.Trial) || acknowledgment.DurationDays <= 0 || acknowledgment.PlanExpiresAt.IsZero() {
			return nil, ErrFinancePrincipalUnresolved
		}
		return &acknowledgment, nil
	}
	if service == "sms_500" || service == "sms_2000" {
		return nil, ErrSMSServiceUnavailable
	}
	if status != "active" {
		return nil, ErrStoreForbidden
	}
	var price int64
	var rank int
	var period string
	if err := tx.QueryRowContext(ctx, `SELECT price,sort_order,billing_period FROM subscription_plans
  WHERE id=$1 AND is_active AND billing_period IN ('month','year') AND price>0 FOR SHARE`, service).Scan(&price, &rank, &period); err != nil {
		if err == sql.ErrNoRows {
			return nil, ErrUnknownSellerService
		}
		return nil, err
	}
	profile, err := readSellerProfile(ctx, tx, ownerID)
	if err != nil {
		return nil, err
	}
	if rank < profile.Rank {
		return nil, ErrPlanDowngrade
	}
	trial := !profile.TrialUsed && profile.PlanID == "base"
	amount := price
	if trial {
		amount = 0
	}
	if quote == nil || quote.Revision != profile.Revision || quote.Amount != amount || quote.ListedPrice != price {
		return nil, ErrPlanChanged
	}
	if !trial {
		available, err := BalanceTx(ctx, tx, FinancialAccount{Type: "seller", ID: storeID})
		if err != nil {
			return nil, err
		}
		if available < amount {
			return nil, ErrStoreInsufficientBalance
		}
		if _, err := tx.ExecContext(ctx, `INSERT INTO seller_service_purchases(store_id,service_type,amount) VALUES($1,$2,$3)`, storeID, service, amount); err != nil {
			return nil, err
		}
	}
	// Preserve already paid days, including the rest of a trial on upgrade.
	// Calendar months/years handle leap years and different month lengths.
	months := 1
	if !trial && period == "year" {
		months = 12
	}
	acknowledgment.ID = storeID
	acknowledgment.ActivePlanID = service
	acknowledgment.Amount = amount
	acknowledgment.Trial = trial
	err = tx.QueryRowContext(ctx, `
 WITH term AS (
   SELECT GREATEST(COALESCE($3::timestamptz,now()),now()) AS starts
 ), renewed AS (
  INSERT INTO seller_profiles(owner_user_id,plan_id,expires_at,trial_used,trial_active,billing_revision)
  SELECT $1,$2,starts+make_interval(months=>$4),true,$5,1 FROM term
  ON CONFLICT (owner_user_id) DO UPDATE SET plan_id=EXCLUDED.plan_id,expires_at=EXCLUDED.expires_at,
   trial_used=true,trial_active=EXCLUDED.trial_active,billing_revision=seller_profiles.billing_revision+1,updated_at=now()
  RETURNING expires_at,billing_revision
 )
 SELECT expires_at,billing_revision,expires_at::date-starts::date FROM renewed CROSS JOIN term`,
		ownerID, service, profile.ExpiresAt, months, trial).Scan(&acknowledgment.PlanExpiresAt, &acknowledgment.Revision, &acknowledgment.DurationDays)
	if err != nil {
		return nil, err
	}
	if err := command.recordTx(ctx, tx, acknowledgment); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return &acknowledgment, nil
}
