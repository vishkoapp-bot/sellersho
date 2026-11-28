package repository

import (
	"context"
	"database/sql"
	"time"
)

// SetSupplierDefaultWarehouse selects one owned, active warehouse. Locking the
// supplier serializes concurrent changes to that supplier's preference.
func (r *SupplierRepository) SetSupplierDefaultWarehouse(ctx context.Context, supplierID, warehouseID string) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if err = LockTransactionRowsTx(ctx, tx, &TransactionLockSet{}, TransactionRowLock{Table: "suppliers", ID: supplierID}); err != nil {
		return err
	}
	var id string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM supplier_warehouses WHERE id=$1 AND supplier_id=$2 AND is_active FOR UPDATE`, warehouseID, supplierID).Scan(&id); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `UPDATE supplier_warehouses SET is_default=false WHERE supplier_id=$1 AND is_default AND id<>$2`, supplierID, id); err != nil {
		return err
	}
	res, err := tx.ExecContext(ctx, `UPDATE supplier_warehouses SET is_default=true WHERE supplier_id=$1 AND id=$2 AND is_active`, supplierID, id)
	if err != nil {
		return err
	}
	if count, err := res.RowsAffected(); err != nil {
		return err
	} else if count != 1 {
		return sql.ErrNoRows
	}
	return tx.Commit()
}
