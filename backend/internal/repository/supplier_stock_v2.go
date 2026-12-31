package repository

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"
)

type StockWorkspacePrecondition struct {
	Stock int
	Key   string
}

// JoyMarket imports without selectable models use a synthetic, initially
// disabled SKU. Only the single, unconfigured placeholder of a published
// direct-shipping product represents the parent itself. Central stock has
// separate on-demand semantics and must never be enabled by this rule.
const inactiveImportedDefaultSQL = `v.product_id=p.id AND p.is_active AND p.product_type='legacy'
	AND p.schema_version<2 AND p.fulfillment_method='supplier_direct' AND p.supplier_base_cost>0
	AND v.is_default AND NOT v.is_active AND v.inventory_mode='tracked'
	AND v.variant_name='پیش‌فرض' AND v.attributes='{}'::jsonb AND v.selection='{}'::jsonb
	AND v.combination_key IS NULL AND v.supplier_base_cost IS NULL
	AND NOT EXISTS (SELECT FROM audit_logs WHERE id='sku-switch-'||v.id::text)
	AND NOT EXISTS (SELECT FROM product_variants sibling WHERE sibling.product_id=p.id AND sibling.id<>v.id)
	AND EXISTS (SELECT FROM product_external_sources pe
		JOIN product_variant_external_sources ve ON ve.source=pe.source AND ve.variant_id=v.id
		WHERE pe.product_id=p.id AND pe.source='joymarket' AND ve.source_variant_id='product-'||pe.source_product_id)`

type workspaceStockReceipt struct {
	StockAdjustmentResult
	Total        int    `json:"requested_stock"`
	Expected     int    `json:"expected_stock"`
	Reason       string `json:"reason"`
	ProductStock int    `json:"product_stock"`
}

func (r *SupplierRepository) UpdateProductStockForVariant(ctx context.Context, supplierID, productID, variantID string, newStock int, reason, actor string) error {
	_, err := r.AdjustProductStock(ctx, supplierID, productID, variantID, newStock, reason, actor)
	return err
}

type StockAdjustmentResult struct {
	ProductID           string           `json:"product_id"`
	VariantID           string           `json:"variant_id"`
	PreviousStock       int              `json:"previous_stock"`
	Stock               int              `json:"stock"`
	Delta               int              `json:"delta"`
	RetiredCodes        []string         `json:"retired_codes"`
	RetiredPrintedCodes []string         `json:"retired_printed_codes"`
	CoverageGap         *UnitCoverageGap `json:"coverage_gap"`
	ProductStock        int              `json:"-"`
}

func (r *SupplierRepository) AdjustProductStock(ctx context.Context, supplier, product, variant string, total int, reason, actor string, precondition ...StockWorkspacePrecondition) (StockAdjustmentResult, error) {
	result := StockAdjustmentResult{ProductID: product, RetiredCodes: []string{}, RetiredPrintedCodes: []string{}}
	if total < 0 || int64(total) > 2147483647 || strings.TrimSpace(reason) == "" || len(reason) > 2000 {
		return result, ErrStockAdjustmentInput
	}
	if variant != "" {
		parsed, err := uuid.Parse(variant)
		if err != nil {
			return result, ErrStockAdjustmentInput
		}
		variant = parsed.String()
	}
	reason = strings.TrimSpace(reason)
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	tx, err := beginProductWrite(ctx, r.db)
	if err != nil {
		return result, err
	}
	defer rollbackProductWrite(ctx, tx)
	locks := []TransactionRowLock{{Table: "suppliers", ID: supplier}, {Table: "products", ID: product}}
	if variant != "" {
		locks = append(locks, TransactionRowLock{Table: "product_variants", ID: variant})
	}
	if err = LockTransactionRowsTx(ctx, tx, &TransactionLockSet{}, locks...); err != nil {
		return result, err
	}
	var owned bool
	if err = tx.QueryRowContext(ctx, `SELECT COALESCE(supplier_id=$2,FALSE),stock FROM products WHERE id=$1`, product, supplier).Scan(&owned, &result.PreviousStock); err != nil {
		return result, err
	}
	if !owned {
		return result, ErrStockOwnership
	}
	var conditional *StockWorkspacePrecondition
	var receiptID string
	if len(precondition) > 0 {
		conditional = &precondition[0]
		if variant == "" || conditional.Stock < 0 || len(conditional.Key) < 8 || len(conditional.Key) > 100 {
			return result, ErrStockAdjustmentInput
		}
		digest := sha256.Sum256([]byte(supplier + "\x00" + actor + "\x00" + conditional.Key))
		receiptID = "WS-STOCK-" + hex.EncodeToString(digest[:20])
		var raw string
		err = tx.QueryRowContext(ctx, `SELECT details FROM audit_logs
			WHERE id=$1 AND operator=$2 AND action='supplier_workspace_sku_stock'`,
			receiptID, "supplier:"+supplier).Scan(&raw)
		if err == nil {
			var receipt workspaceStockReceipt
			if err = json.Unmarshal([]byte(raw), &receipt); err != nil {
				return result, err
			}
			if receipt.ProductID != product || receipt.VariantID != variant || receipt.Total != total ||
				receipt.Expected != conditional.Stock || receipt.Reason != reason {
				return result, ErrVariantWorkspaceConflict
			}
			receipt.StockAdjustmentResult.ProductStock = receipt.ProductStock
			return receipt.StockAdjustmentResult, nil
		}
		if err != sql.ErrNoRows {
			return result, err
		}
	}
	if err := lockStockReservationsForWrite(ctx, tx, product); err != nil {
		return result, err
	}
	action := "supplier_stock_update"
	mode := "legacy"
	parentEdit := variant == ""
	if parentEdit {
		resolved, resolveErr := ResolveLegacyPurchaseVariant(ctx, tx, product, "")
		if resolveErr != nil {
			return result, resolveErr
		}
		variant = resolved
	}
	result.VariantID = variant
	if variant != "" {
		if err = tx.QueryRowContext(ctx, `SELECT inventory_mode FROM product_variants WHERE id=$1 AND product_id=$2 FOR UPDATE`, variant, product).Scan(&mode); err != nil {
			return result, err
		}
		if err = lockExistingUnitCounterTx(ctx, tx, variant); err != nil {
			return result, err
		}
	}
	if mode != "tracked" {
		if conditional != nil {
			return result, ErrStockSKURequired
		}
		result.Stock, err = setSupplierSellableTotalTx(ctx, tx, product, supplier, total, reason, actor, r.inventoryHolds)
		if err != nil {
			return result, err
		}
		result.ProductStock = result.Stock
		result.Delta = result.Stock - result.PreviousStock
		if result.Delta > 0 {
			result.CoverageGap = &UnitCoverageGap{Shortfall: result.Delta, Reason: "legacy_pre_backfill"}
			if err = auditUnitGapTx(ctx, tx, product, variant, "inbound", "", result.Delta, 0); err != nil {
				return result, err
			}
		} else if result.Delta < 0 {
			if spncxStrict {
				return result, ErrUnitCoverageGap
			}
			result.CoverageGap = &UnitCoverageGap{Shortfall: -result.Delta, Reason: "legacy_pre_backfill"}
			if err = auditUnitGapTx(ctx, tx, product, variant, "adjust_decrease", "", -result.Delta, 0); err != nil {
				return result, err
			}
		}
	} else {
		// Only during a reviewed product write (including its rolled-back
		// preview). Activate before the stock calculation so projection limits
		// apply, even when the supplier resubmits the same physical quantity.
		var activated int64
		if parentEdit && total > 0 && ctx.Value(productWriteKey{}) == tx {
			update, err := tx.ExecContext(ctx, `UPDATE product_variants v SET is_active=true
				FROM products p WHERE p.id=$1 AND v.id=$2 AND p.supplier_id=$3 AND `+inactiveImportedDefaultSQL,
				product, variant, supplier)
			if err != nil {
				return result, err
			}
			if activated, err = update.RowsAffected(); err != nil {
				return result, err
			}
		}
		if err = setTrackedSKUStockTx(ctx, tx, product, supplier, variant, total, reason, actor, r.inventoryHolds, &result, conditional); err != nil {
			return result, err
		}
		if err = tx.QueryRowContext(ctx, `SELECT pv.stock,p.stock FROM product_variants pv JOIN products p ON p.id=pv.product_id WHERE pv.id=$1 AND p.id=$2`, variant, product).Scan(&result.Stock, &result.ProductStock); err != nil {
			return result, err
		}
		if activated != 0 && (result.Stock != total || result.ProductStock != total) {
			return result, ErrAmendmentStale
		}
		action = "supplier_sku_stock_update"
	}
	if err = insertSupplierAuditTx(ctx, tx, supplier, action, map[string]interface{}{"product_id": product, "variant_id": variant, "new_stock": result.Stock, "product_stock": result.ProductStock, "reason": strings.TrimSpace(reason), "actor_user_id": actor}); err != nil {
		return result, err
	}
	if conditional != nil {
		receipt := workspaceStockReceipt{StockAdjustmentResult: result, Total: total, Expected: conditional.Stock, Reason: reason, ProductStock: result.ProductStock}
		raw, err := json.Marshal(receipt)
		if err != nil {
			return result, err
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO audit_logs(id,operator,action,category,details)
			VALUES($1,$2,'supplier_workspace_sku_stock','supplier',$3)`,
			receiptID, "supplier:"+supplier, string(raw)); err != nil {
			return result, err
		}
	}
	if err = commitProductWrite(ctx, tx); err != nil {
		return StockAdjustmentResult{}, err
	}
	return result, nil
}
