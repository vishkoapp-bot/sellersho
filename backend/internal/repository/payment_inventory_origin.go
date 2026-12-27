package repository

import (
	"context"
	"database/sql"
	"errors"
)

var ErrInventoryOriginUnavailable = errors.New("shipping origin no longer has sufficient stock")

// checkPaymentOriginCapacity runs under the order's product guards. Two
// checkouts for the same product see each other's committed payment admission.
func checkPaymentOriginCapacity(ctx context.Context, tx *sql.Tx, orderID string) error {
	var quoted, payable, admitted, failed bool
	if err := tx.QueryRowContext(ctx, `
		SELECT COALESCE(o.shipping_quote_id,'')<>'',
		       (`+unpaidOrderEligibility+` AND o.payment_expires_at>clock_timestamp()) IS TRUE,
		       EXISTS (SELECT 1 FROM payment_transactions pay WHERE pay.order_id=o.id AND pay.status='pending'),
		       o.payment_status='failed'
		FROM orders o WHERE o.id=$1
	`, orderID).Scan(&quoted, &payable, &admitted, &failed); err != nil {
		return err
	}
	if failed {
		return ErrPaymentAttemptClosed
	}
	if !quoted {
		return nil
	}
	if !payable {
		return ErrPaymentExpired
	}
	if admitted {
		return nil
	}
	rows, err := tx.QueryContext(ctx, `
		SELECT item.id::text, item.product_id, COALESCE(CASE WHEN v.inventory_mode='tracked' THEN v.id::text END,''),
		       item.quantity, COALESCE(src.origin_type,''), COALESCE(src.warehouse_id,''),
		       COALESCE(src.supplier_warehouse_id,''), COALESCE(src.quantity,0)
		FROM order_items item
		LEFT JOIN product_variants v ON v.id=item.variant_id AND v.product_id=item.product_id
		LEFT JOIN order_item_origins src ON src.order_id=item.order_id AND src.order_item_id=item.id
		WHERE item.order_id=$1
	`, orderID)
	if err != nil {
		return err
	}
	defer rows.Close()

	type pool struct{ product, variant, kind string }
	type origin struct{ warehouse, supplierWarehouse string }
	requested := make(map[pool]map[origin]int)
	lineQuantity, allocated := make(map[string]int), make(map[string]int)
	for rows.Next() {
		var p pool
		var src origin
		var item string
		var quantity, split int
		if err := rows.Scan(&item, &p.product, &p.variant, &quantity, &p.kind, &src.warehouse, &src.supplierWarehouse, &split); err != nil {
			return err
		}
		if split <= 0 || split > quantity-allocated[item] || (p.kind != "warehouse" && p.kind != "supplier") {
			return ErrInventoryOriginUnavailable
		}
		lineQuantity[item] = quantity
		allocated[item] += split
		if requested[p] == nil {
			requested[p] = make(map[origin]int)
		}
		requested[p][src] += split
	}
	if err := rows.Err(); err != nil {
		return err
	}
	if len(requested) == 0 {
		return ErrInventoryOriginUnavailable
	}
	for item, quantity := range lineQuantity {
		if allocated[item] != quantity {
			return ErrInventoryOriginUnavailable
		}
	}
	for p, sources := range requested {
		available, err := availableInventoryOrigins(ctx, tx, p.product, p.variant, p.kind, orderID)
		if err != nil {
			return err
		}
		for _, option := range available {
			src := origin{warehouse: option.WarehouseID, supplierWarehouse: option.SupplierWarehouseID}
			if option.OnDemand || sources[src] <= option.Quantity {
				delete(sources, src)
			}
		}
		if len(sources) != 0 {
			return ErrInventoryOriginUnavailable
		}
	}
	return nil
}
