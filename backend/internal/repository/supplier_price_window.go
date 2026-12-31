package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"math/big"
)

type PriceWindow struct {
	Scope string `json:"scope"`
	Days  int    `json:"days"`
	Cap   int    `json:"capBps"`
}

// Include pre-policy price requests in the same audit trail without
// fabricating a historical window for them.
func (r *PricingRepository) PriceHistory(ctx context.Context, status string, page int, focus ...string) (json.RawMessage, error) {
	var raw []byte
	target := ""
	if len(focus) > 0 {
		target = focus[0]
	}
	err := r.db.QueryRowContext(ctx, `WITH changes AS (
 SELECT i.id,i.product_id,i.supplier_id,i.variant_id,i.old_reference AS old_cost,i.new_reference AS new_cost,
 i.status,i.auto_approved,i.created_at,e.base_cost,e.days,e.cap_bps
 FROM supplier_price_increases i LEFT JOIN supplier_price_events e ON e.request_id=i.id AND NOT e.inherited
 UNION ALL
 SELECT 'reduction-'||e.id,e.product_id,e.supplier_id,e.variant_id,e.old_cost,e.new_cost,
 'approved',true,e.created_at,e.base_cost,e.days,e.cap_bps FROM supplier_price_events e
 WHERE e.request_id IS NULL AND NOT e.inherited AND e.applied_at IS NOT NULL),
 filtered AS (SELECT * FROM changes WHERE ($3='' OR id=$3) AND ($1='all' OR $1=status OR ($1='automatic' AND auto_approved))),
 chunk AS (SELECT * FROM filtered ORDER BY created_at DESC,id DESC LIMIT 30 OFFSET $2)
 SELECT jsonb_build_object('pending',(SELECT count(*) FROM changes WHERE status='pending'),
 'total',(SELECT count(*) FROM filtered),'items',coalesce((SELECT jsonb_agg(jsonb_build_object(
 'id',c.id,'product',coalesce(p.title,c.product_id),'variant',coalesce(v.variant_name,c.variant_id),
 'supplier',coalesce(s.name,c.supplier_id),'before',c.old_cost,'after',c.new_cost,'base',c.base_cost,
 'days',c.days,'capBps',c.cap_bps,'status',c.status,'auto',c.auto_approved,'createdAt',c.created_at)
 ORDER BY c.created_at DESC,c.id DESC)
 FROM chunk c LEFT JOIN products p ON p.id=c.product_id LEFT JOIN suppliers s ON s.id=c.supplier_id
 LEFT JOIN product_variants v ON v.product_id=c.product_id AND v.id::text=c.variant_id),'[]'))`, status, page*30, target).Scan(&raw)
	return raw, err
}

var ErrPriceWindow = errors.New("دسته‌بندی، تعداد روز و سقف افزایش قیمت را بررسی کنید.")

func (r *PricingRepository) SavePriceWindow(ctx context.Context, rule PriceWindow, remove bool, actor string) error {
	if actor == "" || remove && rule.Scope == "" || !remove && (rule.Days < 1 || rule.Days > 3650 || rule.Cap < 0 || rule.Cap > 100000) {
		return ErrPriceWindow
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var result sql.Result
	if remove {
		result, err = tx.ExecContext(ctx, "DELETE FROM supplier_price_windows WHERE scope=$1", rule.Scope)
	} else {
		result, err = tx.ExecContext(ctx, `INSERT INTO supplier_price_windows(scope,days,cap_bps,updated_by)
 SELECT $1,$2,$3,$4 WHERE $1::text='' OR EXISTS (SELECT FROM categories WHERE id=$1 AND is_active)
 ON CONFLICT(scope) DO UPDATE SET days=excluded.days,cap_bps=excluded.cap_bps,updated_by=excluded.updated_by,updated_at=clock_timestamp()`, rule.Scope, rule.Days, rule.Cap, actor)
	}
	if err != nil {
		return err
	}
	if n, err := result.RowsAffected(); err != nil || n != 1 {
		return ErrPriceWindow
	}
	if err = insertPricingAuditTx(ctx, tx, "admin:"+actor, "supplier_price_window", map[string]any{"rule": rule, "removed": remove}); err != nil {
		return err
	}
	return tx.Commit()
}

func (r *PricingRepository) PriceWindows(ctx context.Context) (json.RawMessage, error) {
	var raw []byte
	err := r.db.QueryRowContext(ctx, `SELECT jsonb_build_object(
 'rules',coalesce((SELECT jsonb_agg(jsonb_build_object('scope',scope,'days',days,'capBps',cap_bps) ORDER BY scope)
 FROM (SELECT scope,days,cap_bps FROM supplier_price_windows UNION ALL SELECT '',30,1000 WHERE NOT EXISTS(SELECT FROM supplier_price_windows WHERE scope='')) r),'[]'),
 'categories',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'parent',c.parent_id,'title',concat_ws(' / ',p.title,c.title)) ORDER BY c.title,c.id)
 FROM categories c LEFT JOIN categories p ON p.id=c.parent_id WHERE c.is_active),'[]'))`).Scan(&raw)
	return raw, err
}

func priceWindowTx(ctx context.Context, tx *sql.Tx, product string) (PriceWindow, error) {
	var w PriceWindow
	err := tx.QueryRowContext(ctx, `WITH RECURSIVE tree AS (
 SELECT c.id,c.parent_id,ARRAY[c.id::text] AS path FROM products p JOIN categories c ON p.category_slug=c.slug WHERE p.id=$1
 UNION ALL SELECT c.id,c.parent_id,t.path||c.id::text FROM tree t JOIN categories c ON c.id=t.parent_id WHERE NOT c.id=ANY(t.path)
 )
 SELECT scope,days,cap_bps FROM (
 SELECT w.*,cardinality(t.path) AS priority FROM supplier_price_windows w LEFT JOIN tree t ON w.scope=t.id
 WHERE t.id IS NOT NULL OR w.scope='') rules ORDER BY priority NULLS LAST LIMIT 1`, product).Scan(&w.Scope, &w.Days, &w.Cap)
	if err == sql.ErrNoRows {
		return PriceWindow{Days: 30, Cap: 1000}, nil
	}
	return w, err
}

// Compare whole toman amounts exactly, including at the maximum money range.
func withinPriceWindow(base, next int64, cap int) bool {
	if base <= 0 || next <= 0 {
		return false
	}
	left, right := big.NewInt(next), big.NewInt(base)
	return left.Mul(left, big.NewInt(10000)).Cmp(right.Mul(right, big.NewInt(int64(10000+cap)))) <= 0
}

// Old prices count at the beginning of the interval. A manual decision
// replaces the anchor with its approved price, never with the requested date.
// Parent changes must respect every currently inheriting variant's floor too.
func priceFloorTx(ctx context.Context, tx *sql.Tx, supplier, product, variant string, old int64, days int) (int64, error) {
	var base int64
	err := tx.QueryRowContext(ctx, `WITH history AS (
 SELECT e.*,max(applied_at) FILTER(WHERE manual) OVER(PARTITION BY variant_id) AS reset_at
 FROM supplier_price_events e WHERE product_id=$1 AND supplier_id=$2 AND applied_at>statement_timestamp()-make_interval(days=>$4)
 AND (variant_id=$3 OR ($3='' AND EXISTS(SELECT FROM product_variants v WHERE v.product_id=$1 AND v.id::text=e.variant_id AND v.supplier_base_cost IS NULL))))
 SELECT least($5::bigint,min(CASE WHEN manual THEN new_cost ELSE least(old_cost,new_cost) END)) FROM history
 WHERE reset_at IS NULL OR applied_at>=reset_at`, product, supplier, variant, days, old).Scan(&base)
	return base, err
}

type priceEvent struct {
	Supplier, Product, Variant, Request string
	Old, Next, Base                     int64
	Rule                                PriceWindow
}

func (e priceEvent) record(ctx context.Context, tx *sql.Tx, applied bool) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO supplier_price_events(supplier_id,product_id,variant_id,request_id,old_cost,new_cost,base_cost,days,cap_bps,applied_at)
 VALUES($1,$2,$3,nullif($4,''),$5,$6,$7,$8,$9,CASE WHEN $10 THEN clock_timestamp() END)`, e.Supplier, e.Product, e.Variant, e.Request, e.Old, e.Next, e.Base, e.Rule.Days, e.Rule.Cap, applied)
	if err != nil || !applied || e.Variant != "" {
		return err
	}
	return e.inherit(ctx, tx, false)
}

func (e priceEvent) inherit(ctx context.Context, tx *sql.Tx, manual bool) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO supplier_price_events(supplier_id,product_id,variant_id,request_id,old_cost,new_cost,base_cost,days,cap_bps,applied_at,manual,inherited)
 SELECT $1,$2,v.id::text,nullif($3,''),$4,$5,$6,$7,$8,clock_timestamp(),$9,true
 FROM product_variants v WHERE v.product_id=$2 AND v.supplier_base_cost IS NULL`, e.Supplier, e.Product, e.Request, e.Old, e.Next, e.Base, e.Rule.Days, e.Rule.Cap, manual)
	return err
}

// Called with the supplier, product and (where applicable) SKU locked by
// the edit transaction. This is the only live supplier cost decision.
func applyWindowPrice(ctx context.Context, tx *sql.Tx, supplier, product, variant string, old, next int64, clear bool) (GovernedIncreaseResult, error) {
	var out GovernedIncreaseResult
	if old <= 0 || next <= 0 {
		return out, ErrInvalidProductDetails
	}
	rule, err := priceWindowTx(ctx, tx, product)
	if err != nil {
		return out, err
	}
	base, err := priceFloorTx(ctx, tx, supplier, product, variant, old, rule.Days)
	if err != nil {
		return out, err
	}
	out = GovernedIncreaseResult{Applied: true, OldReference: old, CapPct: float64(rule.Cap) / 100}
	event := priceEvent{Supplier: supplier, Product: product, Variant: variant, Old: old, Next: next, Base: base, Rule: rule}
	if next > old {
		out.Pct = float64(next-old) / float64(old) * 100
		out.Applied = withinPriceWindow(base, next, rule.Cap)
		out.AutoApproved = out.Applied
		var same bool
		err = tx.QueryRowContext(ctx, `SELECT id,old_reference=$4 AND new_reference=$5 AND clear_on_approve=$6 FROM supplier_price_increases
    WHERE product_id=$1 AND supplier_id=$2 AND coalesce(variant_id,'')=$3 AND status='pending' LIMIT 1`, product, supplier, variant, old, next, clear).Scan(&out.RequestID, &same)
		if err == nil && same {
			out.Applied = false
			out.AutoApproved = false
			out.Reason = "above_cap"
			return out, nil
		}
		if err == nil && !out.Applied {
			return out, ErrPriceIncreaseDuplicatePending
		}
		if err != nil && err != sql.ErrNoRows {
			return out, err
		}
		status := "approved"
		if !out.Applied {
			status = "pending"
			out.Reason = "above_cap"
		}
		out.RequestID, err = insertPriceIncreaseTx(ctx, tx, PriceIncreaseRow{ProductID: product, VariantID: variant, SupplierID: supplier, OldReference: old, NewReference: next, Pct: out.Pct, Status: status, ClearOnApprove: clear, AutoApproved: out.Applied, Reviewed: out.Applied})
		if err != nil {
			return out, err
		}
		event.Request = out.RequestID
	}
	if old != next {
		if err = event.record(ctx, tx, out.Applied); err != nil {
			return out, err
		}
	}
	if !out.Applied {
		return out, NotifyCenterReviewers(ctx, tx, "price", out.RequestID, "افزایش قیمت بالاتر از سقف مجاز")
	}
	if variant == "" {
		_, err = tx.ExecContext(ctx, `UPDATE products SET supplier_base_cost=$2,updated_at=now() WHERE id=$1 AND supplier_id=$3`, product, next, supplier)
	} else {
		_, err = tx.ExecContext(ctx, `UPDATE product_variants SET supplier_base_cost=CASE WHEN $3 THEN NULL ELSE $4::bigint END WHERE product_id=$1 AND id=$2`, product, variant, clear, next)
	}
	if err != nil {
		return out, err
	}
	action := "supplier_pricing_update"
	if variant != "" {
		action = "supplier_variant_pricing_update"
	}
	return out, insertSupplierAuditTx(ctx, tx, supplier, action, map[string]any{"product_id": product, "variant_id": variant, "new_supplier_base_cost": next, "cleared": clear, "request_id": out.RequestID, "auto_approved": out.AutoApproved})
}

func finishWindowReview(ctx context.Context, tx *sql.Tx, supplier string, row SupplierPriceIncrease, approve bool) error {
	e := priceEvent{Request: row.ID, Supplier: supplier, Product: row.ProductID, Old: row.OldReference, Next: row.NewReference}
	err := tx.QueryRowContext(ctx, `UPDATE supplier_price_events SET manual=true,applied_at=CASE WHEN $2 THEN clock_timestamp() END
 WHERE request_id=$1 AND NOT inherited AND NOT manual RETURNING variant_id,base_cost,days,cap_bps`, row.ID, approve).Scan(&e.Variant, &e.Base, &e.Rule.Days, &e.Rule.Cap)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	if approve && e.Variant == "" {
		if err = e.inherit(ctx, tx, true); err != nil {
			return err
		}
	}
	var owner, title string
	if err = tx.QueryRowContext(ctx, `SELECT coalesce(s.owner_user_id::text,''),p.title FROM products p JOIN suppliers s ON s.id=p.supplier_id WHERE p.id=$1 AND s.id=$2`, row.ProductID, supplier).Scan(&owner, &title); err != nil {
		return err
	}
	if owner == "" {
		return nil
	}
	kind, status, msg := "proposal_rejected", "rejected", "افزایش قیمت رد شد"
	if approve {
		kind, status, msg = "proposal_approved", "approved", "افزایش قیمت تأیید شد"
	}
	return approvalNoticeTx(ctx, tx, owner, kind, msg, title, map[string]any{"panel": "supplier", "supplier_id": supplier, "product_id": row.ProductID, "price_request_id": row.ID, "status": status})
}
