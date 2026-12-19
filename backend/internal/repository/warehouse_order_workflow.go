package repository

import (
	"context"
	"database/sql"
	"errors"

	"github.com/google/uuid"
	"github.com/lib/pq"
)

func (r *WarehouseRepository) ReviewOutboundStock(ctx context.Context, id, actor string, shortage bool) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	orderID, err := lockWarehouseOutboundOrderTx(ctx, tx, id)
	if err != nil {
		return err
	}
	var status, review string
	if err := tx.QueryRowContext(ctx, `SELECT status, warehouse_stock_review FROM orders WHERE id=$1 AND payment_status='paid'
		AND COALESCE(fulfillment_method,'warehouse') IN ('warehouse','mixed')`, orderID).Scan(&status, &review); err != nil {
		return err
	}
	if status != "pending" && status != "processing" {
		return ErrShipmentState
	}
	next := "verified"
	if shortage {
		next = "shortage"
	}
	if next == review {
		return nil
	}
	if shortage {
		if _, err := tx.ExecContext(ctx, `INSERT INTO audit_logs(id,operator,action,category,details)
			VALUES ($1,$2,'inventory_shortage','warehouse',$3)`, uuid.NewString(), actor, orderID); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE orders SET warehouse_stock_review=$2, updated_at=now() WHERE id=$1`, orderID, next)
	if err != nil {
		return err
	}
	return tx.Commit()
}

func (r *WarehouseRepository) RegisterOutboundTracking(ctx context.Context, id, carrier, tracking string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	orderID, err := lockWarehouseOutboundOrderTx(ctx, tx, id)
	if err != nil {
		return err
	}
	var updated string
	err = tx.QueryRowContext(ctx, `UPDATE orders SET carrier=$2, warehouse_carrier_tracking=$3, updated_at=now()
		WHERE id=$1 AND payment_status='paid' AND status='packed'
		AND COALESCE(fulfillment_method,'warehouse') IN ('warehouse','mixed')
		AND (warehouse_carrier_tracking IS NULL OR (carrier=$2 AND warehouse_carrier_tracking=$3))
		RETURNING id`, orderID, carrier, tracking).Scan(&updated)
	if err == sql.ErrNoRows {
		return ErrShipmentState
	}
	var pgErr *pq.Error
	if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.Constraint == "idx_warehouse_registered_tracking" {
		return ErrTrackingNumberInUse
	}
	if err != nil {
		return err
	}
	return tx.Commit()
}
