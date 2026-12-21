package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"
)

var (
	ErrPlanProducts  = errors.New("profile product allowance exceeded")
	ErrPlanNiches    = fmt.Errorf("%w: profile niche allowance exceeded", ErrStoreInput)
	ErrPlanDomains   = errors.New("profile domain allowance exceeded")
	ErrPlanExpired   = errors.New("renew subscription before adding resources")
	ErrPlanChanged   = errors.New("review the updated subscription quote")
	ErrPlanDowngrade = errors.New("subscription downgrades are not offered")
)

// SellerProfile is private to the owner. Counts include every shop even if it
// is temporarily suspended. A shared product in two shops takes two slots.
type SellerProfile struct {
	PlanID         string     `json:"planId"`
	PlanName       string     `json:"planName"`
	ExpiresAt      *time.Time `json:"expiresAt"`
	Expired        bool       `json:"expired"`
	TrialUsed      bool       `json:"trialUsed"`
	TrialActive    bool       `json:"trialActive"`
	Revision       int64      `json:"revision"`
	NicheIDs       []string   `json:"nicheIds"`
	ProductCount   int        `json:"productCount"`
	StoreCount     int        `json:"storeCount"`
	DomainCount    int        `json:"domainCount"`
	ProductLimit   int        `json:"productLimit"` // 0 means unlimited
	NicheLimit     int        `json:"nicheLimit"`   // 0 means unlimited
	MaxStores      int        `json:"maxStores"`
	AllowedDomains int        `json:"allowedCustomDomains"`
	Rank           int        `json:"rank"`
	Legacy         bool       `json:"legacy"`
}

type profileQuerier interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

// Use one lock order for membership changes, registrations and all quota
// checks. Reading counts in the NEXT statement sees the previous writer's
// commit under READ COMMITTED, including when there was no profile row yet.
func lockSellerProfile(ctx context.Context, tx *sql.Tx, owner string) error {
	_, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('store-registration:' || ($1::uuid)::text, 0))`, owner)
	return err
}

// The lateral fallback supports shops created by older binaries while an
// upgrade is rolling out. It cannot grant an inactive or expired legacy tier.
// Never interpret an unknown plan as an unlimited subscription.
func readSellerProfile(ctx context.Context, db profileQuerier, owner string) (SellerProfile, error) {
	var p SellerProfile
	err := db.QueryRowContext(ctx, `
 WITH owned AS MATERIALIZED (
   SELECT id,active_plan_id,plan_expires_at FROM stores
   WHERE owner_user_id=$1 AND owner_type='dropshipper'
 ), account AS (
   SELECT COALESCE(a.plan_id,old.id,'base') AS id,
      CASE WHEN a.plan_id IS NOT NULL THEN a.expires_at ELSE old.plan_expires_at END AS expires_at,
      COALESCE(a.trial_used,old.id IS NOT NULL) AS trial_used,
      COALESCE(a.trial_active,false) AS trial_active,
      COALESCE(a.billing_revision,0) AS revision,
      COALESCE(a.niche_ids,'{}'::text[]) AS niche_ids
   FROM (SELECT $1::uuid AS owner) AS u
   LEFT JOIN seller_profiles a ON a.owner_user_id=u.owner
   LEFT JOIN LATERAL (
     SELECT sp.id,o.plan_expires_at FROM owned o JOIN subscription_plans sp ON sp.id=o.active_plan_id
     WHERE a.owner_user_id IS NULL AND sp.id IN ('vip','standard','pro') AND sp.is_active
       AND (o.plan_expires_at IS NULL OR o.plan_expires_at>now())
     ORDER BY sp.sort_order DESC, o.plan_expires_at DESC LIMIT 1
   ) old ON true
 )
 SELECT p.id,p.name,a.expires_at,COALESCE(a.expires_at<=now(),false),
   a.trial_used,a.trial_active,a.revision,a.niche_ids,
   (SELECT count(*) FROM store_products x JOIN owned o ON x.store_id=o.id),
   (SELECT count(*) FROM owned),
   (SELECT count(*) FROM store_domains d JOIN owned o ON d.store_id=o.id WHERE d.status<>'disabled'),
   CASE WHEN p.unlimited_products THEN 0 ELSE p.product_limit END,p.niche_limit,
   p.max_stores,p.allowed_custom_domains,p.sort_order,p.billing_period='legacy'
 FROM account a JOIN subscription_plans p ON p.id=a.id`, owner).Scan(
		&p.PlanID, &p.PlanName, &p.ExpiresAt, &p.Expired, &p.TrialUsed, &p.TrialActive, &p.Revision,
		pq.Array(&p.NicheIDs), &p.ProductCount, &p.StoreCount, &p.DomainCount, &p.ProductLimit,
		&p.NicheLimit, &p.MaxStores, &p.AllowedDomains, &p.Rank, &p.Legacy)
	if p.Expired {
		p.TrialActive = false
	}
	return p, err
}

func (r *StoreRepository) SellerProfile(ctx context.Context, owner string) (SellerProfile, error) {
	p, err := readSellerProfile(ctx, r.db, owner)
	if err != nil {
		return p, err
	}
	for _, id := range p.NicheIDs {
		if strings.HasPrefix(id, categoryTopicPrefix) {
			p.NicheIDs, _, err = resolveProfileTopics(ctx, r.db, p.NicheIDs)
			break
		}
	}
	return p, err
}

func containsNewValues(ids, original []string) bool {
	old := make(map[string]bool, len(original))
	for _, id := range original {
		old[id] = true
	}
	for _, id := range ids {
		if !old[id] {
			return true
		}
	}
	return false
}

func saveProfileNiches(ctx context.Context, tx *sql.Tx, owner string, ids []string) error {
	p, err := readSellerProfile(ctx, tx, owner)
	if err != nil {
		return err
	}
	selected, valid, err := resolveProfileTopics(ctx, tx, ids)
	if err != nil {
		return err
	}
	if valid != len(ids) {
		return ErrStoreInput
	}
	if containsNewValues(selected, p.NicheIDs) {
		if p.Expired {
			return ErrPlanExpired
		}
		if p.NicheLimit > 0 && len(selected) > p.NicheLimit {
			return ErrPlanNiches
		}
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO seller_profiles(owner_user_id,plan_id,expires_at,trial_used,niche_ids) VALUES($1,$2,$3,$4,$5)
  ON CONFLICT(owner_user_id) DO UPDATE SET niche_ids=EXCLUDED.niche_ids,updated_at=now()`, owner, p.PlanID, p.ExpiresAt, p.TrialUsed, pq.Array(selected))
	return err
}

func checkProductSlots(ctx context.Context, tx *sql.Tx, owner, store string, ids []string) error {
	if err := lockSellerProfile(ctx, tx, owner); err != nil {
		return err
	}
	var old []string
	if err := tx.QueryRowContext(ctx, `SELECT ARRAY(SELECT product_id::text FROM store_products WHERE store_id=s.id)
  FROM stores s WHERE s.id=$1 AND s.owner_user_id=$2 AND s.owner_type='dropshipper' FOR UPDATE`, store, owner).Scan(pq.Array(&old)); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrStoreForbidden
		}
		return err
	}
	if !containsNewValues(ids, old) {
		return nil
	}
	p, err := readSellerProfile(ctx, tx, owner)
	if err != nil {
		return err
	}
	if p.Expired {
		return ErrPlanExpired
	}
	if p.ProductLimit > 0 && p.ProductCount-len(old)+len(ids) > p.ProductLimit {
		return ErrPlanProducts
	}
	return nil
}
