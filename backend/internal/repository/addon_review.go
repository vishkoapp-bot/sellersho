package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/lib/pq"
)

func validateAddonRequest(ctx context.Context, tx *sql.Tx, supplierID string, a *SupplierAddon) error {
	if validateAddonMoney(a) != nil || strings.TrimSpace(a.Title) == "" || (a.Kind != "physical" && a.Kind != "service") {
		return ErrStoreInput
	}
	if a.LinkedProductID != nil {
		if a.Kind != "physical" || a.PriceMode != "fixed" || a.PriceValue != 0 || a.CapToman != 0 {
			return ErrStoreInput
		}
		var owned bool
		if err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM products WHERE id=$1 AND supplier_id=$2)`, *a.LinkedProductID, supplierID).Scan(&owned); err != nil {
			return err
		}
		if !owned {
			return ErrApprovalTargetChanged
		}
	}
	return nil
}

// Replace the receipt as well as the reviewed data. An open admin tab must
// never approve content that the supplier changed after the tab loaded.
func queueAddonReview(ctx context.Context, tx *sql.Tx, supplierID string, a *SupplierAddon) error {
	if err := validateAddonRequest(ctx, tx, supplierID, a); err != nil {
		return err
	}
	raw, err := addonData(a)
	if err != nil {
		return err
	}
	err = tx.QueryRowContext(ctx, `SELECT id FROM pending_approvals WHERE entity_type='product_addon' AND requested_by=$1 AND target_id=$2 AND status='pending' AND requested_data=$3::jsonb ORDER BY created_at DESC,id LIMIT 1`, supplierID, a.ID, raw).Scan(&a.RequestID)
	if err == nil {
		return nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE pending_approvals SET status='rejected',reviewed_at=NOW(),rejection_reason='نسخه جدیدتری ارسال شد'
   WHERE entity_type='product_addon' AND target_id=$1 AND requested_by=$2 AND status='pending'`, a.ID, supplierID)
	if err != nil {
		return err
	}
	requestID := "prop-addon-" + uuid.NewString()
	_, err = tx.ExecContext(ctx, `INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status)
  VALUES($1,'product_addon',$2,$3,$4,$5,'pending')`, requestID, a.ID, a.Title, raw, supplierID)
	if err != nil {
		return err
	}
	a.RequestID = requestID
	return notifyApprovalReviewersTx(ctx, tx, requestID)
}

func reviewSupplierAddon(ctx context.Context, tx *sql.Tx, addonID, supplierID, status, reason string, raw []byte) error {
	// Supplier edits already hold this row while replacing the approval.
	// Return a conflict instead of waiting on the opposite lock order.
	var current string
	err := tx.QueryRowContext(ctx, `SELECT approval_status FROM product_addons
  WHERE id=$1 AND owner_type='supplier' AND owner_supplier_id=$2 FOR UPDATE NOWAIT`, addonID, supplierID).Scan(&current)
	var pgErr *pq.Error
	if errors.Is(err, sql.ErrNoRows) || (errors.As(err, &pgErr) && pgErr.Code == "55P03") {
		return ErrApprovalTargetChanged
	}
	if err != nil {
		return err
	}
	if status == "rejected" {
		if current == "approved" {
			return nil
		}
		_, err = tx.ExecContext(ctx, `UPDATE product_addons SET approval_status='rejected',rejection_reason=$1,is_active=FALSE,updated_at=NOW() WHERE id=$2`, reason, addonID)
		return err
	}
	var a SupplierAddon
	if json.Unmarshal(raw, &a) != nil {
		return ErrStoreInput
	}
	if err := validateAddonRequest(ctx, tx, supplierID, &a); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, `UPDATE product_addons SET title=$1,description=$2,kind=$3,price_mode=$4,price_value=$5,
  cap_toman=$6,sort_order=$7,linked_product_id=$8,approval_status='approved',rejection_reason=NULL,updated_at=NOW()
  WHERE id=$9`, a.Title, a.Description, a.Kind, a.PriceMode, a.PriceValue, a.CapToman, a.SortOrder, a.LinkedProductID, addonID)
	return err
}

func addonData(a *SupplierAddon) ([]byte, error) {
	return json.Marshal(map[string]any{
		"title": a.Title, "description": a.Description, "kind": a.Kind, "priceMode": a.PriceMode,
		"priceValue": a.PriceValue, "capToman": a.CapToman, "sortOrder": a.SortOrder, "linkedProductId": a.LinkedProductID,
	})
}
