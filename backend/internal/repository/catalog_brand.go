package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/drup/platform/internal/domain"
	"github.com/google/uuid"
	"github.com/lib/pq"
	"strings"
)

const BrandRequestKind = "brand_request"

var ErrOutstandingCorrections = errors.New("همهٔ فیلدهای ردشده را اصلاح کنید تا درخواست به صف بررسی برگردد.")
var ErrBrandTaken = errors.New("این برند ثبت شده یا در انتظار بررسی است.")
var ErrBrandDenied = errors.New("این برند برای شما در این دسته در دسترس نیست.")
var ErrTopicMismatch = errors.New("موضوع با دستهٔ کالا هم‌خوانی ندارد. دسته و موضوع را دوباره انتخاب کنید.")

type BrandRequest struct {
	Name         string `json:"name"`
	Origin       string `json:"origin"`
	Relation     string `json:"relation"`
	Website      string `json:"website"`
	Description  string `json:"description"`
	Shared       bool   `json:"shared"`
	DocumentType string `json:"documentType,omitempty"`
	Document     []byte `json:"-"`
}

func (r *SupplierRepository) RequestBrand(ctx context.Context, supplier string, b BrandRequest) (string, error) {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	var taken bool
	err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT FROM dk_category_brands WHERE catalog_brand_key(title_fa)=catalog_brand_key($1) OR catalog_brand_key(title_en)=catalog_brand_key($1))`, b.Name).Scan(&taken)
	if err != nil {
		return "", err
	}
	if taken {
		return "", ErrBrandTaken
	}
	id := "brand-" + uuid.NewString()
	raw, err := json.Marshal(b)
	if err != nil {
		return "", err
	}
	if err = lockPendingSubmission(ctx, tx, "brand", supplier); err != nil {
		return "", err
	}
	var prior string
	err = tx.QueryRowContext(ctx, `SELECT b.id FROM supplier_brand_requests b JOIN pending_approvals a ON a.id=b.id AND a.requested_by=b.supplier_id AND a.entity_type='brand_request' AND a.status='pending' WHERE b.supplier_id=$1 AND b.status='pending' AND a.requested_data=$2::jsonb AND b.document IS NOT DISTINCT FROM $3::bytea LIMIT 1`, supplier, raw, b.Document).Scan(&prior)
	if err == nil {
		return prior, tx.Commit()
	}
	if err != sql.ErrNoRows {
		return "", err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status,created_at)
 VALUES($1,'brand_request',$1,$2,$3,$4,'pending',now())`, id, "ثبت برند "+b.Name, raw, supplier)
	if err != nil {
		return "", err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO supplier_brand_requests(id,supplier_id,name,origin,relation,shared,website,description,document_type,document)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,NULLIF($9,''),$10)`, id, supplier, b.Name, b.Origin, b.Relation, b.Shared, b.Website, b.Description, b.DocumentType, b.Document)
	if err != nil {
		var pg *pq.Error
		if errors.As(err, &pg) && pg.Constraint == "supplier_brands_reserved" {
			return "", ErrBrandTaken
		}
		return "", err
	}
	if err = notifyApprovalReviewersTx(ctx, tx, id); err != nil {
		return "", err
	}
	return id, tx.Commit()
}

func (r *AdminRepository) BrandDocument(ctx context.Context, id string) (string, []byte, error) {
	var mime string
	var data []byte
	err := r.db.QueryRowContext(ctx, "SELECT document_type,document FROM supplier_brand_requests WHERE id=$1 AND document IS NOT NULL", id).Scan(&mime, &data)
	return mime, data, err
}

func reviewBrand(ctx context.Context, tx *sql.Tx, id, supplier, status, reason string) error {
	var owner, name string
	err := tx.QueryRowContext(ctx, `UPDATE supplier_brand_requests b SET status=$3 FROM suppliers s
 WHERE b.supplier_id=s.id AND b.id=$1 AND b.supplier_id=$2 AND b.status='pending'
 RETURNING coalesce(s.owner_user_id::text,''),b.name`, id, supplier, status).Scan(&owner, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrApprovalTargetChanged
	}
	if err != nil || owner == "" {
		return err
	}
	title, kind := "برند تأیید شد", NotifKindProposalApproved
	if status == "rejected" {
		title, kind = "درخواست برند رد شد", NotifKindApprovalRejected
	}
	body := name
	if reason != "" {
		body += " — " + reason
	}
	return approvalNoticeTx(ctx, tx, owner, kind, title, body, map[string]any{"panel": "supplier", "entity_type": BrandRequestKind, "approval_id": id, "status": status})
}

func (r *SupplierRepository) BrandOptions(ctx context.Context, supplier string) ([]domain.CategoryBrand, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT -brand_number,name FROM supplier_brand_requests WHERE status='approved' AND (shared OR supplier_id=$1) ORDER BY name`, supplier)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	list := []domain.CategoryBrand{}
	for rows.Next() {
		var b domain.CategoryBrand
		if err := rows.Scan(&b.ID, &b.TitleFa); err != nil {
			return nil, err
		}
		list = append(list, b)
	}
	return list, rows.Err()
}

// An option hidden in a browser is still forgeable. Validate the supplier
// and actual category a second time inside the publication transaction.
func validateBrand(ctx context.Context, tx *sql.Tx, supplier, slug, brand, product string) error {
	brand = strings.TrimSpace(brand)
	if brand == "" || supplier == "" {
		return nil
	}
	var allowed bool
	err := tx.QueryRowContext(ctx, `SELECT COALESCE(
 (SELECT status='approved' AND (shared OR supplier_id=$1) AND name=$3 FROM supplier_brand_requests
 WHERE name_key=catalog_brand_key($3) AND status<>'rejected'),
 EXISTS(SELECT FROM dk_category_brands b JOIN categories c ON c.id=b.category_id WHERE c.slug=$2 AND b.title_fa=$3)
 OR EXISTS(SELECT FROM products WHERE id=$4 AND supplier_id=$1 AND brand=$3 AND category_slug=$2))`, supplier, slug, brand, product).Scan(&allowed)
	if err != nil {
		return err
	}
	if !allowed {
		return ErrBrandDenied
	}
	return nil
}

func validateTopics(ctx context.Context, tx *sql.Tx, slug string, ids []string) error {
	var count int
	err := tx.QueryRowContext(ctx, `SELECT count(*) FROM niches n WHERE n.id=ANY($1) AND
 (EXISTS(SELECT FROM catalog_topic_matches m WHERE m.slug=$2 AND m.niche_id=n.id)
 OR (n.category_slug=$2 AND NOT EXISTS(SELECT FROM niche_category_roots r WHERE r.niche_id=n.id)
 AND EXISTS(SELECT FROM categories WHERE slug=$2 AND is_active)))`, pq.Array(ids), slug).Scan(&count)
	if err != nil {
		return err
	}
	if count == 0 || count != len(ids) {
		return ErrTopicMismatch
	}
	return nil
}

func proposalTopics(data map[string]any) []string {
	var ids []string
	for _, key := range []string{"nicheIds", "niche_ids"} {
		if raw, ok := data[key].([]string); ok {
			return raw
		}
		if raw, ok := data[key].([]any); ok {
			for _, v := range raw {
				id, _ := v.(string)
				ids = append(ids, id)
			}
			return ids
		}
	}
	return ids
}
