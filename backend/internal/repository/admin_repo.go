package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/drup/platform/internal/customdomain"
	"github.com/lib/pq"
)

type PendingApproval struct {
	ID              string                 `json:"id" db:"id"`
	EntityType      string                 `json:"entityType" db:"entity_type"`
	TargetID        string                 `json:"targetId" db:"target_id"`
	Title           string                 `json:"title" db:"title"`
	RequestedData   map[string]interface{} `json:"requestedData"`
	WarehouseNames  map[string]string      `json:"warehouseNames,omitempty"`
	StoreName       string                 `json:"storeName,omitempty"`
	CurrentValue    string                 `json:"currentValue,omitempty"`
	RequestedBy     string                 `json:"requestedBy" db:"requested_by"`
	Status          string                 `json:"status" db:"status"` // 'pending' | 'approved' | 'rejected'
	RejectionReason *string                `json:"rejectionReason" db:"rejection_reason"`
	CreatedAt       time.Time              `json:"createdAt" db:"created_at"`
	ReviewedAt      *time.Time             `json:"reviewedAt" db:"reviewed_at"`
}

type AuditLog struct {
	ID        string    `json:"id" db:"id"`
	Timestamp time.Time `json:"timestamp" db:"timestamp"`
	Operator  string    `json:"operator" db:"operator"`
	Action    string    `json:"action" db:"action"`
	Category  string    `json:"category" db:"category"`
	Details   string    `json:"details" db:"details"`
}

type AdminRepository struct {
	db *sql.DB
}

var (
	ErrInvalidApprovalDecision = errors.New("approval status must be approved or rejected")
	ErrApprovalNotPending      = errors.New("approval is not pending")
	ErrApprovalTargetChanged   = errors.New("approval target no longer matches the request")
	ErrStoreSlugTaken          = errors.New("store slug is already taken")
)

func NewAdminRepository(db *sql.DB) *AdminRepository {
	return &AdminRepository{db: db}
}

// GetPendingApprovals returns items from the approval inbox
func (r *AdminRepository) GetPendingApprovals(ctx context.Context, status string) ([]PendingApproval, error) {
	query := `
		SELECT a.id, a.entity_type, a.target_id, a.title, a.requested_data, a.requested_by,
		       a.status, a.rejection_reason, a.created_at, a.reviewed_at,
		       COALESCE(s.name, ''), COALESCE(CASE a.entity_type
		         WHEN 'store_name' THEN s.name WHEN 'store_slug' THEN s.slug END, ''),
		       CASE WHEN a.entity_type IN ('product_amendment','proposed_product') THEN (
		         SELECT jsonb_object_agg(sw.id,sw.name) FROM supplier_warehouses sw
		         WHERE sw.supplier_id=a.requested_by AND strpos(a.requested_data::text,to_jsonb(sw.id)::text)>0
		       ) END
		FROM pending_approvals a
		LEFT JOIN stores s ON a.status = 'pending'
		  AND a.entity_type IN ('store_name','store_slug','custom_domain')
		  AND s.id = a.target_id AND s.owner_user_id::text = a.requested_by
		  AND s.owner_type = 'dropshipper'
	`
	var rows *sql.Rows
	var err error

	if status != "" && status != "all" {
		query += " WHERE a.status = $1 ORDER BY a.created_at DESC, a.id DESC"
		rows, err = r.db.QueryContext(ctx, query, status)
	} else {
		query += " ORDER BY a.created_at DESC, a.id DESC"
		rows, err = r.db.QueryContext(ctx, query)
	}

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []PendingApproval
	for rows.Next() {
		var item PendingApproval
		var rawData, warehouseNames []byte
		if err := rows.Scan(
			&item.ID, &item.EntityType, &item.TargetID, &item.Title, &rawData, &item.RequestedBy,
			&item.Status, &item.RejectionReason, &item.CreatedAt, &item.ReviewedAt, &item.StoreName, &item.CurrentValue, &warehouseNames,
		); err != nil {
			return nil, err
		}
		if len(warehouseNames) > 0 {
			if err := json.Unmarshal(warehouseNames, &item.WarehouseNames); err != nil {
				return nil, err
			}
		}
		_ = json.Unmarshal(rawData, &item.RequestedData)
		list = append(list, item)
	}
	return list, rows.Err()
}

// Administrative submissions follow the same ownership, quota, validation,
// notification and replay rules as the seller routes. Never echo client
// supplied IDs, previous values, titles, timestamps or review metadata.
func (r *AdminRepository) CreatePendingApproval(ctx context.Context, item PendingApproval) (PendingApproval, error) {
	var result PendingApproval
	value, _ := item.RequestedData["value"].(string)
	var slug string
	err := r.db.QueryRowContext(ctx, `SELECT slug FROM stores WHERE id=$1 AND owner_user_id::text=$2 AND owner_type='dropshipper'`, item.TargetID, item.RequestedBy).Scan(&slug)
	if errors.Is(err, sql.ErrNoRows) {
		return result, ErrStoreForbidden
	}
	if err != nil {
		return result, err
	}
	id, err := NewStoreRepository(r.db).RequestStoreChangeReceipt(ctx, item.RequestedBy, slug, item.EntityType, value)
	if err != nil {
		return result, err
	}
	var raw []byte
	err = r.db.QueryRowContext(ctx, `SELECT id,entity_type,target_id,title,requested_data,requested_by,status,created_at,reviewed_at,rejection_reason
 FROM pending_approvals WHERE id=$1 AND target_id=$2 AND requested_by=$3 AND entity_type=$4`, id, item.TargetID, item.RequestedBy, item.EntityType).
		Scan(&result.ID, &result.EntityType, &result.TargetID, &result.Title, &raw, &result.RequestedBy, &result.Status, &result.CreatedAt, &result.ReviewedAt, &result.RejectionReason)
	if err != nil {
		return result, err
	}
	err = json.Unmarshal(raw, &result.RequestedData)
	return result, err
}

// GetPendingApprovalEntityType returns the entity_type of one
// pending_approvals row (sql.ErrNoRows when the id is unknown). The
// approvals inbox uses it to route proposed_product reviews through
// the supplier proposal pipeline instead of the generic status flip.
func (r *AdminRepository) GetPendingApprovalEntityType(ctx context.Context, id string) (string, error) {
	var entityType string
	err := r.db.QueryRowContext(ctx, `SELECT entity_type FROM pending_approvals WHERE id = $1`, id).Scan(&entityType)
	if err != nil {
		return "", err
	}
	return entityType, nil
}

// ReviewPendingApproval updates status of approval item
func (r *AdminRepository) ReviewPendingApproval(ctx context.Context, id, status, reason string) error {
	if status != "approved" && status != "rejected" {
		return ErrInvalidApprovalDecision
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var entity, title, requester, targetID, currentStatus string
	var raw []byte
	err = tx.QueryRowContext(ctx, `SELECT entity_type,title,requested_by,target_id,status,requested_data
		FROM pending_approvals WHERE id=$1 FOR UPDATE`, id).
		Scan(&entity, &title, &requester, &targetID, &currentStatus, &raw)
	if err != nil {
		return err
	}
	now := time.Now()
	var domain string
	switch entity {
	case "proposed_product":
		return ErrApprovalTargetChanged
	case BrandRequestKind, "warranty_property", "store_name", "store_slug", "product_addon":
		if currentStatus != "pending" {
			return ErrApprovalNotPending
		}
		if status == "approved" {
			reason = ""
		}
		if entity == BrandRequestKind {
			err = reviewBrand(ctx, tx, id, requester, status, reason)
		} else if entity == "warranty_property" {
			err = reviewWarrantyProperty(ctx, tx, id, targetID, requester, status, reason, raw, now)
		} else if entity == "product_addon" {
			err = reviewSupplierAddon(ctx, tx, targetID, requester, status, reason, raw)
		} else if status == "approved" {
			err = applyStoreChangeApproval(ctx, tx, targetID, requester, entity, raw, now)
		}
		if err != nil {
			return err
		}
	case "custom_domain":
		if currentStatus == status {
			return ErrApprovalNotPending
		}
		var requested struct {
			Value string `json:"value"`
		}
		if json.Unmarshal(raw, &requested) != nil || requested.Value == "" {
			return ErrApprovalTargetChanged
		}
		domain = requested.Value
		var latest string
		if err = tx.QueryRowContext(ctx, `SELECT p.id FROM pending_approvals p JOIN stores s ON s.id=p.target_id
 WHERE p.target_id=$1 AND p.entity_type='custom_domain' AND p.requested_data->>'value'=$2
 AND s.owner_user_id::text=$3 ORDER BY p.created_at DESC,p.id DESC LIMIT 1`, targetID, domain, requester).Scan(&latest); err != nil {
			return err
		}
		if latest != id {
			return ErrApprovalTargetChanged
		}
		if status == "approved" {
			reason = ""
		}
	default:
		// Never represent a generic status flip as a published change.
		return ErrApprovalTargetChanged
	}
	query := `
		UPDATE pending_approvals
		SET status = $1, rejection_reason = NULLIF($2, ''), reviewed_at = $3
		WHERE id = $4
	`
	if _, err := tx.ExecContext(ctx, query, status, reason, now, id); err != nil {
		return err
	}
	storeDecision := entity == "store_name" || entity == "store_slug" || entity == "custom_domain"
	if entity == "warranty_property" || entity == "product_addon" {
		if err = NotifyCenterDecision(ctx, tx, entity, id, status, reason); err != nil {
			return err
		}
	}
	if storeDecision && currentStatus != status {
		if err = notifyStoreDecisionTx(ctx, tx, id, entity, targetID, requester, title, status, reason); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// Custom domain approvals remain revocable. Invalidate after the
	// commit so subsequent requests pick up the new allow decision.
	if domain != "" {
		customdomain.DefaultAllowCache.Invalidate(domain)
	}
	return nil
}

func reviewWarrantyProperty(ctx context.Context, tx *sql.Tx, approvalID, requestID, supplierID, status, reason string, raw []byte, now time.Time) error {
	var requested struct {
		RequestID string `json:"warranty_request_id"`
	}
	if err := json.Unmarshal(raw, &requested); err != nil {
		return ErrApprovalTargetChanged
	}
	// Earlier approvals can carry the request ID only in their data.
	if requested.RequestID != "" {
		requestID = requested.RequestID
	}
	var currentStatus, name, description string
	err := tx.QueryRowContext(ctx, `SELECT status,proposed_name,description FROM warranty_property_requests
		WHERE id=$1 AND supplier_id=$2 FOR UPDATE`, requestID, supplierID).Scan(&currentStatus, &name, &description)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrApprovalTargetChanged
	}
	if err != nil {
		return err
	}
	if currentStatus != "pending" {
		return ErrApprovalNotPending
	}
	var propertyID string
	if status == "approved" {
		err := tx.QueryRowContext(ctx, `INSERT INTO warranty_properties(id,name,description,status,created_by)
			VALUES($1,$2,$3,'active',$4)
			ON CONFLICT (lower(trim(name))) DO UPDATE SET status='active' RETURNING id`,
			"WPROP-"+approvalID, name, description, supplierID).Scan(&propertyID)
		if err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE warranty_property_requests
		SET status=$1, rejection_reason=NULLIF($2,''), approved_property_id=NULLIF($3,''), reviewed_at=$4 WHERE id=$5`,
		status, reason, propertyID, now, requestID)
	return err
}

func applyStoreChangeApproval(ctx context.Context, tx *sql.Tx, storeID, ownerID, kind string, raw []byte, now time.Time) error {
	var requested struct {
		Value         string  `json:"value"`
		PreviousValue *string `json:"previousValue"`
	}
	if err := json.Unmarshal(raw, &requested); err != nil {
		return ErrStoreInput
	}
	value, err := normalizeStoreChangeValue(kind, requested.Value)
	if err != nil {
		return err
	}
	query := `UPDATE stores SET name=$1, updated_at=$2 WHERE id=$3 AND owner_user_id::text=$4
		AND owner_type='dropshipper' AND ($5::text IS NULL OR name=$5) RETURNING id`
	if kind == "store_slug" {
		// The storefront resolves case-insensitively, including legacy
		// mixed-case slugs. The unique constraint handles concurrent
		// writes of the same normalized slug.
		var exists bool
		err := tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM stores WHERE lower(slug)=$1 AND id<>$2)`, value, storeID).Scan(&exists)
		if err != nil {
			return err
		}
		if exists {
			return ErrStoreSlugTaken
		}
		query = `UPDATE stores SET slug=$1, updated_at=$2 WHERE id=$3 AND owner_user_id::text=$4
			AND owner_type='dropshipper' AND ($5::text IS NULL OR slug=$5) RETURNING id`
	}
	var updatedID string
	err = tx.QueryRowContext(ctx, query, value, now, storeID, ownerID, requested.PreviousValue).Scan(&updatedID)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrApprovalTargetChanged
	}
	var pgErr *pq.Error
	if kind == "store_slug" && errors.As(err, &pgErr) && pgErr.Code == "23505" {
		return ErrStoreSlugTaken
	}
	return err
}

// GetAuditLogs returns enterprise system audit trails
func (r *AdminRepository) GetAuditLogs(ctx context.Context, category string) ([]AuditLog, error) {
	query := `SELECT id, timestamp, operator, action, category, details FROM audit_logs`
	var rows *sql.Rows
	var err error

	if category != "" && category != "all" {
		query += " WHERE category = $1 ORDER BY timestamp DESC LIMIT 100"
		rows, err = r.db.QueryContext(ctx, query, category)
	} else {
		query += " ORDER BY timestamp DESC LIMIT 100"
		rows, err = r.db.QueryContext(ctx, query)
	}

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	logs := make([]AuditLog, 0)
	for rows.Next() {
		var l AuditLog
		if err := rows.Scan(&l.ID, &l.Timestamp, &l.Operator, &l.Action, &l.Category, &l.Details); err != nil {
			return nil, err
		}
		logs = append(logs, l)
	}
	return logs, rows.Err()
}

// InsertAuditLog inserts a new enterprise audit entry
func (r *AdminRepository) InsertAuditLog(ctx context.Context, log AuditLog) error {
	query := `
		INSERT INTO audit_logs (id, timestamp, operator, action, category, details)
		VALUES ($1, NOW(), $2, $3, $4, $5)
	`
	_, err := r.db.ExecContext(ctx, query, log.ID, log.Operator, log.Action, log.Category, log.Details)
	return err
}

type AdminUser struct {
	ID        string    `json:"id"`
	Mobile    string    `json:"mobile"`
	FullName  string    `json:"fullName"`
	Role      string    `json:"role"`
	Username  string    `json:"username"`
	IsActive  bool      `json:"isActive"`
	CreatedAt time.Time `json:"createdAt"`
}

type AdminStore struct {
	ID                  string    `json:"id"`
	Name                string    `json:"name"`
	Slug                string    `json:"slug"`
	OwnerName           string    `json:"ownerName"`
	ProfitMarginPercent float64   `json:"profitMarginPercent"`
	Status              string    `json:"status"`
	RejectionReason     *string   `json:"rejectionReason,omitempty"`
	CreatedAt           time.Time `json:"createdAt"`
}

type SuspiciousTransaction struct {
	ID          string    `json:"id"`
	OrderNumber string    `json:"orderNumber"`
	Amount      int64     `json:"amount"`
	FlagReason  string    `json:"flagReason"`
	RiskScore   int       `json:"riskScore"`
	CreatedAt   time.Time `json:"createdAt"`
}

func (r *AdminRepository) GetUsers(ctx context.Context, role, status string) ([]AdminUser, error) {
	query := `
		SELECT id, mobile, full_name, role, COALESCE(username, ''), is_active, created_at
		FROM users
		WHERE 1=1
	`
	args := []interface{}{}
	argIdx := 1
	if role != "" {
		query += fmt.Sprintf(" AND role = $%d", argIdx)
		args = append(args, role)
		argIdx++
	}
	if status == "active" {
		query += " AND is_active = TRUE"
	} else if status == "blocked" || status == "inactive" {
		query += " AND is_active = FALSE"
	}
	query += " ORDER BY created_at DESC LIMIT 100"

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []AdminUser
	for rows.Next() {
		var u AdminUser
		if err := rows.Scan(&u.ID, &u.Mobile, &u.FullName, &u.Role, &u.Username, &u.IsActive, &u.CreatedAt); err != nil {
			return nil, err
		}
		list = append(list, u)
	}
	return list, nil
}

func (r *AdminRepository) SetUserActiveStatus(ctx context.Context, userID string, isActive bool) error {
	_, err := r.db.ExecContext(ctx, `UPDATE users SET is_active = $1, updated_at = NOW() WHERE id::text = $2 OR username = $2`, isActive, userID)
	return err
}

func (r *AdminRepository) GetPendingStores(ctx context.Context) ([]AdminStore, error) {
	query := `
		SELECT id, name, slug, owner_name, profit_margin_percent, status, rejection_reason, created_at
		FROM stores
		WHERE status = 'pending'
		ORDER BY created_at DESC
	`
	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []AdminStore
	for rows.Next() {
		var s AdminStore
		if err := rows.Scan(&s.ID, &s.Name, &s.Slug, &s.OwnerName, &s.ProfitMarginPercent, &s.Status, &s.RejectionReason, &s.CreatedAt); err != nil {
			return nil, err
		}
		list = append(list, s)
	}
	return list, nil
}

func (r *AdminRepository) ReviewStore(ctx context.Context, storeID, status, rejectionReason string) error {
	if status != "active" && status != "rejected" {
		return ErrInvalidApprovalDecision
	}
	if status == "active" {
		rejectionReason = ""
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var owner string
	err = tx.QueryRowContext(ctx, `UPDATE stores SET status=$1,rejection_reason=NULLIF($2,''),updated_at=NOW()
 WHERE id=$3 AND status='pending' RETURNING COALESCE(owner_user_id::text,'')`, status, rejectionReason, storeID).Scan(&owner)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrApprovalNotPending
	}
	if err != nil {
		return err
	}
	if owner != "" {
		body := "فروشگاه تأیید شد."
		if status == "rejected" {
			body = "درخواست فروشگاه رد شد. " + rejectionReason
		}
		if err = approvalNoticeTx(ctx, tx, owner, NotifKindRequestReviewed, "پذیرش فروشگاه", body, map[string]any{"panel": "seller", "entity_type": "store", "store_id": storeID, "request_id": storeID, "status": status}); err != nil {
			return err
		}
	}
	return tx.Commit()
}

func (r *AdminRepository) LockStoreMargin(ctx context.Context, storeID string, lockedMargin float64) error {
	_, err := r.db.ExecContext(ctx, `
		UPDATE stores
		SET is_margin_locked_by_admin = TRUE, custom_store_margin_override = $1, updated_at = NOW()
		WHERE id = $2
	`, lockedMargin, storeID)
	return err
}

func (r *AdminRepository) GetSuspiciousTransactions(ctx context.Context) ([]SuspiciousTransaction, error) {
	query := `
		SELECT o.id, o.order_number, o.total_amount,
		       CASE
		           WHEN o.total_amount > 50000000 THEN 'مبلغ نامتعارف بالاتر از ۵۰ میلیون تومان'
		           WHEN o.status = 'cancelled' THEN 'سفارش لغو شده با تراکنش مشکوک'
		           ELSE 'توالی سفارش سریع در زمان کوتاه'
		       END as flag_reason,
		       85 as risk_score,
		       o.created_at
		FROM orders o
		ORDER BY o.total_amount DESC
		LIMIT 10
	`
	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []SuspiciousTransaction
	for rows.Next() {
		var t SuspiciousTransaction
		if err := rows.Scan(&t.ID, &t.OrderNumber, &t.Amount, &t.FlagReason, &t.RiskScore, &t.CreatedAt); err != nil {
			return nil, err
		}
		list = append(list, t)
	}
	return list, rows.Err()
}
