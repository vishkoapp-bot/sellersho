package repository

import (
	"context"
	"database/sql"
	"errors"
)

// StoreSetupSignals are the durable per-store facts behind the goal
// dashboard roadmap: whether this store's link was ever shared and
// whether this store ever received an order (not a 31-day window, so an
// established seller never falls back to the setup roadmap).
type StoreSetupSignals struct {
	LinkShared bool `json:"linkShared"`
	Visited    bool `json:"visited"`
	Paid       bool `json:"paid"`
	HasOrders  bool `json:"hasOrders"`
}

var ErrStoreNotOwned = errors.New("store not owned by seller")

func (r *StoreRepository) ownedStoreID(ctx context.Context, ownerUserID, slug string) (string, error) {
	var id string
	err := r.db.QueryRowContext(ctx,
		`SELECT id FROM stores WHERE slug=$1 AND owner_user_id=$2`, slug, ownerUserID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return "", ErrStoreNotOwned
	}
	return id, err
}

// RecordStoreLinkShare durably ticks roadmap step 4 for exactly this
// store. No campaign/attribution condition: organic sellers count too.
func (r *StoreRepository) RecordStoreLinkShare(ctx context.Context, ownerUserID, slug string) error {
	id, err := r.ownedStoreID(ctx, ownerUserID, slug)
	if err != nil {
		return err
	}
	_, err = r.db.ExecContext(ctx,
		`INSERT INTO store_link_shares (store_id) VALUES ($1) ON CONFLICT (store_id) DO NOTHING`, id)
	return err
}

func (r *StoreRepository) StoreSetupSignals(ctx context.Context, ownerUserID, slug string) (StoreSetupSignals, error) {
	id, err := r.ownedStoreID(ctx, ownerUserID, slug)
	if err != nil {
		return StoreSetupSignals{}, err
	}
	var signals StoreSetupSignals
	err = r.db.QueryRowContext(ctx, `
		SELECT EXISTS (SELECT 1 FROM store_link_shares WHERE store_id=$1),
		       EXISTS (SELECT 1 FROM orders WHERE store_id=$1),
		       EXISTS (SELECT 1 FROM store_view_daily d JOIN store_addresses a ON a.slug=d.store_slug WHERE a.store_id=$1 AND d.views>0),
		       EXISTS (SELECT 1 FROM orders WHERE store_id=$1 AND payment_status='paid' AND status NOT IN ('cancelled','returned','refunded'))`, id).
		Scan(&signals.LinkShared, &signals.HasOrders, &signals.Visited, &signals.Paid)
	return signals, err
}
