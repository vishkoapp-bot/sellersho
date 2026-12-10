package repository

import (
	"context"
	"errors"
	"time"
)

// RebuildInventoryHolds re-creates Redis holds for live pending orders from
// canonical PostgreSQL state (PERF-04 §4.5). It is the MANUAL recovery path
// after Redis data loss — see docs/operations/redis-recovery.md — and is
// deliberately not wired to boot: auto-rebuild risks resurrecting holds for
// orders whose payment already failed, while the manual path runs with PG
// as the authority and a human watching the count.
//
// A hold is rebuilt only for an order that is still payable: payment
// pending, status pending/processing, inventory not yet captured, and the
// payment deadline still in the future. Cancelled, expired, paid, and
// captured orders never get a hold back. Re-holding an order that already
// has one is idempotent (same member, quantity replaced, deadline renewed
// to the order's own deadline capped at 15 minutes, as in
// reserveOrderInventory). Per-order failures are joined and do not stop
// the remaining orders; the returned count is the number of pools rebuilt.
func (r *OrderRepository) RebuildInventoryHolds(ctx context.Context, redisClient *RedisClient) (rebuilt int, err error) {
	if redisClient == nil {
		return 0, errors.New("redis client unavailable")
	}
	rows, err := r.db.QueryContext(ctx, `
		SELECT o.id, o.payment_expires_at, oi.product_id, COALESCE(oi.variant_id::text,''), oi.quantity
		FROM orders o JOIN order_items oi ON oi.order_id = o.id
		WHERE o.payment_status = 'pending' AND o.status IN ('pending','processing')
		  AND NOT o.inventory_captured AND o.payment_expires_at > NOW()
		ORDER BY o.id, oi.product_id, oi.variant_id`)
	if err != nil {
		return 0, err
	}
	defer rows.Close()

	type holdGroup struct {
		orderID  string
		deadline time.Time
		ref      InventoryHoldRef
		quantity int
	}
	var groups []*holdGroup
	index := make(map[string]*holdGroup)
	for rows.Next() {
		var g holdGroup
		var variant string
		if err := rows.Scan(&g.orderID, &g.deadline, &g.ref.ProductID, &variant, &g.quantity); err != nil {
			rows.Close()
			return rebuilt, err
		}
		g.ref.VariantID = variant
		key := g.orderID + "\x00" + g.ref.ProductID + "\x00" + variant
		if existing, ok := index[key]; ok {
			existing.quantity += g.quantity
			continue
		}
		cp := g
		index[key] = &cp
		groups = append(groups, &cp)
	}
	if err := rows.Err(); err != nil {
		return rebuilt, err
	}

	var failures []error
	catalog := NewCatalogRepository(r.db)
	for _, g := range groups {
		deadline := g.deadline
		if maximum := time.Now().Add(15 * time.Minute); maximum.Before(deadline) {
			deadline = maximum
		}
		if err := catalog.ReserveInventoryHold(ctx, redisClient, g.orderID, g.ref, g.quantity, deadline); err != nil {
			failures = append(failures, err)
			continue
		}
		rebuilt++
	}
	return rebuilt, errors.Join(failures...)
}
