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

// Only the review coordinator owns the transaction during validation and publication.
// Direct repository callers retain their existing transaction boundaries.
type productWriteKey struct{}
type productQueries interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func productDB(ctx context.Context, db *sql.DB) productQueries {
	if tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx); ok {
		return tx
	}
	return db
}

func beginProductWrite(ctx context.Context, db *sql.DB) (*sql.Tx, error) {
	if tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx); ok {
		return tx, nil
	}
	return db.BeginTx(ctx, nil)
}

func commitProductWrite(ctx context.Context, tx *sql.Tx) error {
	if ctx.Value(productWriteKey{}) == tx {
		return nil
	}
	return tx.Commit()
}

func rollbackProductWrite(ctx context.Context, tx *sql.Tx) {
	if ctx.Value(productWriteKey{}) != tx {
		tx.Rollback()
	}
}

const ProductAmendmentKind = "product_amendment"

var ErrLastProductImage = errors.New("آخرین تصویر قابل حذف نیست. ابتدا تصویر دیگری اضافه کنید.")
var ErrAmendmentStale = errors.New("اطلاعات کالا تغییر کرده است. درخواست را رد کنید تا با اطلاعات تازه ثبت شود.")
var ErrInvalidProductDetails = errors.New("اطلاعات کالا، دسته‌بندی، موضوع و ابعاد را بررسی کنید.")

type ProductAmendment struct {
	directAdmin bool
	Action      string          `json:"action"`
	Product     string          `json:"productId"`
	Method      string          `json:"method"`
	Operation   string          `json:"operation"`
	Changes     json.RawMessage `json:"changes"`
	Previous    json.RawMessage `json:"previous"`
	Actor       string          `json:"actor"`
	Key         string          `json:"key,omitempty"`
}
type ApplyAmendment func(context.Context, string, ProductAmendment) error

// A revision has no independent identity, HTTP method or product per line.
// Only the same supplier's fixed, reviewable write paths are permitted.
func revisionModelID(id string) bool {
	parsed, err := uuid.Parse(id)
	return err == nil && parsed.String() == id
}

type revisionLine struct {
	Operation string          `json:"operation"`
	Changes   json.RawMessage `json:"changes"`
}

func (a ProductAmendment) RevisionParts() ([]ProductAmendment, error) {
	var body struct {
		Edits []revisionLine `json:"edits"`
	}
	if json.Unmarshal(a.Changes, &body) != nil || len(body.Edits) == 0 || len(body.Edits) > 300 {
		return nil, ErrInvalidProductDetails
	}
	seen := make(map[string]bool)
	parts := make([]ProductAmendment, 0, len(body.Edits))
	for _, line := range body.Edits {
		key := line.Operation
		var fields map[string]json.RawMessage
		if json.Unmarshal(line.Changes, &fields) != nil || len(fields) == 0 {
			return nil, ErrInvalidProductDetails
		}
		switch line.Operation {
		case "details", "pricing", "origin", "supply-option", "gallery":
		case "availability":
			// Direct admin saves carry availability separately from edits.
			if a.directAdmin {
				return nil, ErrInvalidProductDetails
			}
		case "stock":
			var stock struct {
				Variant  string `json:"variantId"`
				Expected *int   `json:"expectedStock"`
			}
			if json.Unmarshal(line.Changes, &stock) != nil || stock.Expected == nil || (stock.Variant != "" && !revisionModelID(stock.Variant)) {
				return nil, ErrInvalidProductDetails
			}
			key += ":" + stock.Variant
		default:
			path := strings.Split(line.Operation, "/")
			if len(path) != 3 || path[0] != "variants" || !revisionModelID(path[1]) {
				return nil, ErrInvalidProductDetails
			}
			switch path[2] {
			case "model", "pricing", "remove", "add", "gallery", "physical", "cart-limits", "sale":

			default:
				return nil, ErrInvalidProductDetails
			}
		}
		if seen[key] {
			return nil, ErrInvalidProductDetails
		}
		seen[key] = true
		parts = append(parts, ProductAmendment{Product: a.Product, Actor: a.Actor, Method: "PUT", Operation: line.Operation, Changes: line.Changes})
	}
	return parts, nil
}

// Match only the affected fields. A sale invalidates an absolute inventory edit,
// but must not prevent a description change.
func amendmentBaseline(ctx context.Context, tx *sql.Tx, supplier string, a *ProductAmendment) (string, error) {
	var title string
	var locked string
	if err := tx.QueryRowContext(ctx, "SELECT id FROM suppliers WHERE id=$1 AND approval_status='approved' FOR NO KEY UPDATE", supplier).Scan(&locked); err != nil {
		return "", err
	}
	if a.Product == "origin/bulk" {
		var bulk struct {
			Warehouse string   `json:"warehouseId"`
			IDs       []string `json:"productIds"`
		}
		if json.Unmarshal(a.Changes, &bulk) != nil || bulk.Warehouse == "" {
			return "", ErrInvalidProductDetails
		}
		var ids pq.StringArray
		err := tx.QueryRowContext(ctx, `SELECT array_agg(id ORDER BY id) FROM (SELECT id FROM products WHERE supplier_id=$1 AND fulfillment_method='supplier_direct' AND origin_supplier_warehouse_id IS NULL AND ($2::varchar[] IS NULL OR id=ANY($2)) ORDER BY id FOR UPDATE) locked`, supplier, pq.Array(bulk.IDs)).Scan(&ids)
		if err != nil {
			return "", err
		}
		if len(ids) == 0 || bulk.IDs != nil && len(ids) != len(bulk.IDs) {
			return "", ErrAmendmentStale
		}
		bulk.IDs = ids
		a.Changes, _ = json.Marshal(bulk)
		a.Previous = json.RawMessage("null")
		return "کالاهای بدون مبدأ", nil
	}
	if err := tx.QueryRowContext(ctx, `SELECT title FROM products WHERE supplier_id=$1 AND id=$2 FOR UPDATE`, supplier, a.Product).Scan(&title); err != nil {
		return "", err
	}
	op := strings.Split(a.Operation, "/")
	variant := ""
	if len(op) >= 3 && op[0] == "variants" {
		variant = op[1]
	}
	var raw []byte
	var err error
	switch {
	case a.Operation == "revision":
		parts, err := a.RevisionParts()
		if err != nil {
			return "", err
		}
		previous := make([]revisionLine, 0, len(parts))
		var skuStock bool
		if err := tx.QueryRowContext(ctx, "SELECT coalesce(schema_version,1)=2 FROM products WHERE id=$1", a.Product).Scan(&skuStock); err != nil {
			return "", err
		}
		for _, part := range parts {
			if _, err := amendmentBaseline(ctx, tx, supplier, &part); err != nil {
				return "", err
			}
			if part.Operation == "stock" {
				var requested struct {
					Expected int    `json:"expectedStock"`
					Variant  string `json:"variantId"`
				}
				var current struct {
					Stock int `json:"stock"`
				}
				if json.Unmarshal(part.Changes, &requested) != nil || json.Unmarshal(part.Previous, &current) != nil || requested.Expected != current.Stock {
					return "", ErrAmendmentStale
				}
				if skuStock != (requested.Variant != "") {
					return "", ErrInvalidProductDetails
				}
				if skuStock {
					var tracked bool
					if err := tx.QueryRowContext(ctx, "SELECT inventory_mode='tracked' FROM product_variants WHERE product_id=$1 AND id=$2", a.Product, requested.Variant).Scan(&tracked); err != nil {
						return "", err
					}
					if !tracked {
						return "", ErrInvalidProductDetails
					}
				}
			}
			previous = append(previous, revisionLine{Operation: part.Operation, Changes: part.Previous})
		}
		raw, err = json.Marshal(map[string]any{"edits": previous})
		if err != nil {
			return "", err
		}
	case variant != "" && op[2] == "remove":
		err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('name',variant_name,'stock',stock,'active',is_active,'price',supplier_base_cost,'isDefault',is_default,'images',coalesce((SELECT jsonb_agg(image_url ORDER BY sort_order,created_at,id) FROM product_variant_images WHERE variant_id=v.id),'[]'::jsonb)) FROM product_variants v WHERE product_id=$1 AND id=$2 FOR UPDATE`, a.Product, variant).Scan(&raw)
	case variant != "" && op[2] == "add":
		raw = []byte("null")
	case a.Operation == "gallery" || variant != "" && op[2] == "gallery":
		if variant == "" {
			err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('images',coalesce((SELECT jsonb_agg(image_url ORDER BY sort_order,created_at,id) FROM product_images WHERE product_id=p.id),CASE WHEN coalesce(image_url,'')='' THEN '[]'::jsonb ELSE jsonb_build_array(image_url) END)) FROM products p WHERE id=$1`, a.Product).Scan(&raw)
		} else {
			err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('name',variant_name,'images',coalesce((SELECT jsonb_agg(image_url ORDER BY sort_order,created_at,id) FROM product_variant_images WHERE variant_id=v.id),'[]'::jsonb)) FROM product_variants v WHERE product_id=$1 AND id=$2 FOR UPDATE`, a.Product, variant).Scan(&raw)
		}
	case a.Operation == "details":
		raw, err = readAmendmentDetails(ctx, tx, supplier, a.Product)
	case a.Operation == "stock":
		var stock struct {
			Variant string `json:"variantId"`
		}
		if json.Unmarshal(a.Changes, &stock) != nil {
			return "", ErrInvalidProductDetails
		}
		if stock.Variant == "" {
			// A disabled import placeholder contributes zero to the parent even
			// when its physical stock changes. Include it in the stale-review guard.
			err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('stock',p.stock) ||
				COALESCE((SELECT jsonb_build_object('inactiveDefaultId',v.id,'inactiveDefaultStock',v.stock)
					FROM product_variants v WHERE `+inactiveImportedDefaultSQL+` FOR UPDATE OF v), '{}'::jsonb)
				FROM products p WHERE p.id=$1`, a.Product).Scan(&raw)
		} else {
			err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('stock',stock,'name',variant_name) FROM product_variants WHERE product_id=$1 AND id=$2 FOR UPDATE`, a.Product, stock.Variant).Scan(&raw)
		}
	case strings.Contains(a.Operation, "images"):
		if variant == "" {
			err = tx.QueryRowContext(ctx, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'imageUrl',image_url) ORDER BY sort_order,id),'[]') FROM product_images WHERE product_id=$1`, a.Product).Scan(&raw)
		} else {
			err = tx.QueryRowContext(ctx, `SELECT COALESCE(jsonb_agg(jsonb_build_object('id',id,'imageUrl',image_url) ORDER BY sort_order,id),'[]') FROM product_variant_images WHERE variant_id=$1 AND EXISTS(SELECT 1 FROM product_variants WHERE id=$1 AND product_id=$2)`, variant, a.Product).Scan(&raw)
		}
	case variant != "":
		err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('name',variant_name,'price',supplier_base_cost,'sale',sale_price,'from',sale_from,'to',sale_to,'min',min_cart_qty,'max',max_cart_qty,'weight',weight_grams,'length',length_mm,'width',width_mm,'height',height_mm,'active',is_active,'isDefault',is_default,'taxClass',tax_class,'shippingClass',shipping_class) FROM product_variants WHERE product_id=$1 AND id=$2 FOR UPDATE`, a.Product, variant).Scan(&raw)
	default:
		err = tx.QueryRowContext(ctx, `SELECT jsonb_build_object('price',supplier_base_cost,'active',is_active,'origin',origin_supplier_warehouse_id,'supplyOption',supply_option)->$2::text FROM products WHERE id=$1`, a.Product, map[string]string{"pricing": "price", "availability": "active", "origin": "origin", "supply-option": "supplyOption"}[a.Operation]).Scan(&raw)
	}
	if err != nil {
		return "", err
	}
	if a.Method == "DELETE" && op[0] == "images" {
		var images []any
		if json.Unmarshal(raw, &images) != nil || len(images) < 2 {
			return "", ErrLastProductImage
		}
	}
	if len(raw) == 0 {
		raw = []byte("null")
	}
	a.Previous = raw
	return title, nil
}

func (r *SupplierRepository) RequestAmendment(ctx context.Context, supplier string, a ProductAmendment, apply ApplyAmendment) (string, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	id, err := queueAmendmentTx(ctx, tx, supplier, a, apply)
	if err != nil {
		return "", err
	}
	return id, tx.Commit()
}

func queueAmendmentTx(ctx context.Context, tx *sql.Tx, supplier string, a ProductAmendment, apply ApplyAmendment) (string, error) {
	if a.Actor == "" || supplier == "" {
		return "", sql.ErrNoRows
	}
	if _, err := tx.ExecContext(ctx, "SELECT pg_advisory_xact_lock(hashtextextended($1,0))", "product-amendment:"+supplier+":"+a.Product); err != nil {
		return "", err
	}
	title, err := amendmentBaseline(ctx, tx, supplier, &a)
	if err != nil {
		return "", err
	}
	raw, err := json.Marshal(a)
	if err != nil {
		return "", err
	}
	var id string
	var same bool
	err = tx.QueryRowContext(ctx, `SELECT id,requested_data::jsonb-'key'=$4::jsonb-'key' FROM pending_approvals WHERE requested_by=$1 AND target_id=$2 AND entity_type='product_amendment' AND status='pending' AND requested_data->>'operation'=$3 AND ($3<>'stock' OR (requested_data->'changes'->>'variantId') IS NOT DISTINCT FROM ($4::jsonb->'changes'->>'variantId')) LIMIT 1`, supplier, a.Product, a.Operation, string(raw)).Scan(&id, &same)
	if err == nil {
		if same {
			return id, nil
		}
		return "", ErrApprovalNotPending
	}
	if err != sql.ErrNoRows {
		return "", err
	}
	// Exercise the same validators, inventory holds and price policy as publication.
	// No writes from the preview survive this savepoint.
	if _, err = tx.ExecContext(ctx, "SAVEPOINT preview_product"); err != nil {
		return "", err
	}
	if err = apply(context.WithValue(ctx, productWriteKey{}, tx), supplier, a); err != nil {
		return "", err
	}
	if _, err = tx.ExecContext(ctx, "ROLLBACK TO SAVEPOINT preview_product"); err != nil {
		return "", err
	}
	id = "edit-" + uuid.NewString()
	_, err = tx.ExecContext(ctx, `INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status) VALUES($1,'product_amendment',$2,$3,$4,$5,'pending')`, id, a.Product, truncateRunes(a.Action+" • "+title, 190), string(raw), supplier)
	if err != nil {
		return "", err
	}
	if err = notifyApprovalReviewersTx(ctx, tx, id); err != nil {
		return "", err
	}
	return id, nil
}

func (r *SupplierRepository) ReviewAmendment(ctx context.Context, id, decision, reason, admin string, apply ApplyAmendment) error {
	if admin == "" || decision != "approved" && decision != "rejected" {
		return ErrInvalidApprovalDecision
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var supplier, title, status, target string
	var raw []byte
	err = tx.QueryRowContext(ctx, `SELECT requested_by,title,status,target_id,requested_data FROM pending_approvals WHERE id=$1 AND entity_type='product_amendment' FOR UPDATE`, id).Scan(&supplier, &title, &status, &target, &raw)
	if err != nil {
		return err
	}
	if status != "pending" {
		return ErrApprovalNotPending
	}
	var a ProductAmendment
	if json.Unmarshal(raw, &a) != nil || a.Product != target {
		return ErrApprovalTargetChanged
	}
	msg := "درخواست ویرایش کالا رد شد"
	kind := "proposal_rejected"
	if decision == "approved" {
		before := string(a.Previous)
		if _, err = amendmentBaseline(ctx, tx, supplier, &a); err != nil {
			return err
		}
		var matches bool
		if err = tx.QueryRowContext(ctx, "SELECT $1::jsonb=$2::jsonb", before, string(a.Previous)).Scan(&matches); err != nil {
			return err
		}
		if !matches {
			return ErrAmendmentStale
		}
		if err = apply(context.WithValue(ctx, productWriteKey{}, tx), supplier, a); err != nil {
			return err
		}
		reason = ""
		msg = "ویرایش کالا تأیید شد"
		kind = "proposal_approved"
	}
	_, err = tx.ExecContext(ctx, `UPDATE pending_approvals SET status=$2,rejection_reason=NULLIF($3,''),reviewed_at=now(),requested_data=requested_data::jsonb||jsonb_build_object('reviewer',$4::text) WHERE id=$1`, id, decision, reason, admin)
	if err != nil {
		return err
	}
	var owner string
	if err = tx.QueryRowContext(ctx, "SELECT COALESCE(owner_user_id::text,'') FROM suppliers WHERE id=$1", supplier).Scan(&owner); err != nil {
		return err
	}
	if owner != "" {
		if reason != "" {
			title += " • " + reason
		}
		if err = approvalNoticeTx(ctx, tx, owner, kind, msg, title, map[string]any{"panel": "supplier", "supplier_id": supplier, "proposal_id": id, "product_id": target, "status": decision, "entity_type": ProductAmendmentKind}); err != nil {
			return err
		}
	}
	return tx.Commit()
}
