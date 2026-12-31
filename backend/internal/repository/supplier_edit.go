package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"
)

type supplierEditKey struct{}

type SupplierEditReceipt struct {
	ProductID        string   `json:"productId"`
	AmendmentID      string   `json:"amendmentId,omitempty"`
	Applied          int      `json:"appliedCount"`
	PendingPrices    []string `json:"pendingPrices"`
	StockNeedsOrigin bool     `json:"stockNeedsOrigin,omitempty"`
	Status           string   `json:"status"`
}

func liveEdit(ctx context.Context) *SupplierEditReceipt {
	receipt, _ := ctx.Value(supplierEditKey{}).(*SupplierEditReceipt)
	return receipt
}

func RecordPendingEditPrice(ctx context.Context, id string) {
	if receipt := liveEdit(ctx); receipt != nil {
		receipt.PendingPrices = append(receipt.PendingPrices, id)
	}
}

// Existing products and SKUs only. Creation, model additions and content
// changes keep their original review path. All parts commit or roll back together.
func (r *SupplierRepository) SubmitSupplierEdit(ctx context.Context, supplier string, a ProductAmendment, apply ApplyAmendment) (SupplierEditReceipt, error) {
	receipt := SupplierEditReceipt{ProductID: a.Product, Status: "applied", PendingPrices: []string{}}
	if a.Actor == "" || supplier == "" {
		return receipt, sql.ErrNoRows
	}
	if op := strings.Split(a.Operation, "/"); len(op) >= 3 && op[0] == "variants" && !revisionModelID(op[1]) {
		return receipt, ErrInvalidProductDetails
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return receipt, err
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "product-amendment:"+supplier+":"+a.Product); err != nil {
		return receipt, err
	}
	if _, err = amendmentBaseline(ctx, tx, supplier, &a); err != nil {
		return receipt, err
	}
	parts := []ProductAmendment{a}
	if a.Operation == "revision" {
		parts, err = a.RevisionParts()
		if err != nil {
			return receipt, err
		}
	}
	var direct, pending []revisionLine
	// A first stock assignment cannot be credited to an unapproved origin.
	// Keep just that dependent adjustment with the origin for review.
	var needsOrigin bool
	for _, part := range parts {
		if part.Operation == "origin" && a.Operation == "revision" {
			if err = tx.QueryRowContext(ctx, `SELECT origin_supplier_warehouse_id IS NULL FROM products WHERE id=$1`, a.Product).Scan(&needsOrigin); err != nil {
				return receipt, err
			}
		}
	}
	for _, part := range parts {
		op := part.Operation
		line := revisionLine{Operation: op, Changes: part.Changes}
		switch {
		case op == "stock" && needsOrigin:
			receipt.StockNeedsOrigin = true
			pending = append(pending, line)
		case op == "stock" || op == "availability" || op == "pricing" || strings.HasPrefix(op, "variants/") && strings.HasSuffix(op, "/pricing"):
			direct = append(direct, line)
		case strings.HasPrefix(op, "variants/") && strings.HasSuffix(op, "/model"):
			// A model line can also contain a rename, tax, shipping and default
			// changes. Only the active bit is ever written without content review.
			var model ModelDetails
			if json.Unmarshal(part.Changes, &model) != nil || model.Active == nil {
				return receipt, ErrInvalidProductDetails
			}
			id := strings.Split(op, "/")[1]
			var active, metadataChanged bool
			if err = tx.QueryRowContext(ctx, `SELECT is_active,variant_name<>$3 OR is_default<>$4 OR
     coalesce(shipping_class,'')<>$5 OR coalesce(tax_class,'')<>$6
     FROM product_variants WHERE product_id=$1 AND id=$2 FOR UPDATE`,
				a.Product, id, strings.TrimSpace(model.Name), model.Default, model.Shipping, model.Tax).Scan(&active, &metadataChanged); err != nil {
				return receipt, err
			}
			if active != *model.Active {
				// An explicit supplier switch takes precedence over the legacy
				// first-stock repair, including when both occur in the same form.
				if _, err = tx.ExecContext(ctx, `INSERT INTO audit_logs(id,operator,action,category,details)
				 VALUES('sku-switch-'||$1,'supplier:'||$2,'supplier_controls_availability','supplier',$3)
				 ON CONFLICT(id) DO NOTHING`, id, supplier, a.Actor); err != nil {
					return receipt, err
				}
				if _, err = tx.ExecContext(ctx, `UPDATE product_variants SET is_active=$3 WHERE product_id=$1 AND id=$2`, a.Product, id, *model.Active); err != nil {
					return receipt, err
				}
				if err = insertSupplierAuditTx(ctx, tx, supplier, "supplier_variant_availability", map[string]any{"actor": a.Actor, "product_id": a.Product, "variant_id": id, "active": *model.Active}); err != nil {
					return receipt, err
				}
				receipt.Applied++
			}
			if metadataChanged {
				pending = append(pending, line)
			}
		default:
			pending = append(pending, line)
		}
	}
	subset := func(lines []revisionLine) ProductAmendment {
		copy := a
		if a.Operation == "revision" {
			copy.Changes, _ = json.Marshal(map[string]any{"edits": lines})
		}
		return copy
	}
	if len(direct) > 0 {
		live := context.WithValue(context.WithValue(ctx, productWriteKey{}, tx), supplierEditKey{}, &receipt)
		if err = apply(live, supplier, subset(direct)); err != nil {
			return receipt, err
		}
		receipt.Applied += len(direct) - len(receipt.PendingPrices)
	}
	if len(pending) > 0 {
		receipt.AmendmentID, err = queueAmendmentTx(ctx, tx, supplier, subset(pending), apply)
		if err != nil {
			return receipt, err
		}
	}
	if receipt.AmendmentID != "" || len(receipt.PendingPrices) > 0 {
		receipt.Status = "pending"
		if receipt.Applied > 0 {
			receipt.Status = "partial"
		}
	}
	return receipt, tx.Commit()
}
