package repository

import (
	"context"
	"database/sql"
	"time"

	"github.com/drup/platform/internal/catalogpage"
)

type AdminStoreDirectoryRow struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	Slug      string    `json:"slug"`
	OwnerName string    `json:"ownerName"`
	OwnerType string    `json:"ownerType"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"createdAt"`
}

type AdminStoreProfile struct {
	AdminStoreDirectoryRow
	AccountName     string             `json:"accountName"`
	AccountMobile   string             `json:"accountMobile"`
	AccountEmail    string             `json:"accountEmail"`
	AccountActive   *bool              `json:"accountActive"`
	OwnerPhone      string             `json:"ownerPhone"`
	Description     string             `json:"description"`
	CustomDomain    string             `json:"customDomain"`
	Plan            string             `json:"plan"`
	PlanExpiresAt   *time.Time         `json:"planExpiresAt"`
	ContractVersion int                `json:"contractVersion"`
	Margin          float64            `json:"margin"`
	MarginOverride  *float64           `json:"marginOverride"`
	MarginLocked    bool               `json:"marginLocked"`
	RejectionReason string             `json:"rejectionReason"`
	ProductCount    int                `json:"productCount"`
	OrderCount      int                `json:"orderCount"`
	Domains         []AdminStoreDomain `json:"domains"`
}

type AdminStoreDomain struct {
	Name   string `json:"name"`
	Status string `json:"status"`
}

func (r *AdminRepository) GetStoreProfile(ctx context.Context, id string) (AdminStoreProfile, error) {
	var profile AdminStoreProfile
	err := r.db.QueryRowContext(ctx, `
		SELECT s.id, s.name, s.slug, s.owner_name, s.owner_type, s.status, s.created_at,
		       COALESCE(u.full_name, ''), COALESCE(u.mobile, ''), COALESCE(u.email, ''), u.is_active,
		       s.owner_phone, COALESCE(s.description, ''),
		       COALESCE(sp.plan_id,s.active_plan_id), CASE WHEN sp.plan_id IS NULL THEN s.plan_expires_at ELSE sp.expires_at END, s.signed_contract_version,
		       s.profit_margin_percent, s.custom_store_margin_override, s.is_margin_locked_by_admin,
		       COALESCE(s.rejection_reason, ''), (SELECT count(*) FROM store_products WHERE store_id = s.id),
		       (SELECT count(*) FROM orders WHERE store_id = s.id)
		FROM stores s LEFT JOIN users u ON u.id = s.owner_user_id LEFT JOIN seller_profiles sp ON sp.owner_user_id=s.owner_user_id
		WHERE s.id = $1 AND s.owner_type = 'dropshipper'`, id).Scan(
		&profile.ID, &profile.Name, &profile.Slug, &profile.OwnerName, &profile.OwnerType, &profile.Status, &profile.CreatedAt,
		&profile.AccountName, &profile.AccountMobile, &profile.AccountEmail, &profile.AccountActive,
		&profile.OwnerPhone, &profile.Description, &profile.Plan, &profile.PlanExpiresAt, &profile.ContractVersion,
		&profile.Margin, &profile.MarginOverride, &profile.MarginLocked, &profile.RejectionReason, &profile.ProductCount, &profile.OrderCount,
	)
	if err != nil {
		return profile, err
	}
	profile.Domains = []AdminStoreDomain{}
	rows, err := r.db.QueryContext(ctx, `SELECT d.domain, d.status, d.verified_at IS NOT NULL AND (`+approvedDomainSQL+`)
        FROM store_domains d WHERE d.store_id = $1 ORDER BY d.verified_at DESC NULLS LAST, d.domain`, id)
	if err != nil {
		return profile, err
	}
	defer rows.Close()
	for rows.Next() {
		var domain AdminStoreDomain
		var verified bool
		if err := rows.Scan(&domain.Name, &domain.Status, &verified); err != nil {
			return profile, err
		}
		if domain.Status == "active" {
			switch {
			case !verified:
				domain.Status = "pending_dns"
			case profile.Status != "active":
				domain.Status = "disabled"
			case profile.CustomDomain == "":
				profile.CustomDomain = domain.Name
			}
		}
		profile.Domains = append(profile.Domains, domain)
	}
	return profile, rows.Err()
}

type AdminStoreActivityRow struct {
	ID            string    `json:"id"`
	Title         string    `json:"title"`
	Status        string    `json:"status"`
	PaymentStatus string    `json:"paymentStatus,omitempty"`
	Amount        int64     `json:"amount"`
	CreatedAt     time.Time `json:"createdAt"`
}

func (r *AdminRepository) ListStoreActivity(ctx context.Context, id string, orders bool, opts ListPageOptions) (ListPage[AdminStoreActivityRow], error) {
	limit := NormalizeListLimit(opts.Limit)
	page := ListPage[AdminStoreActivityRow]{Items: []AdminStoreActivityRow{}, Limit: limit}
	var after *time.Time
	var afterID string
	if opts.Cursor != "" {
		at, key, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return page, err
		}
		after, afterID = &at, key
	}
	var exists bool
	if err := r.db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM stores WHERE id = $1 AND owner_type = 'dropshipper')`, id).Scan(&exists); err != nil {
		return page, err
	}
	if !exists {
		return page, sql.ErrNoRows
	}
	query := `SELECT p.id, p.title, CASE WHEN p.is_active THEN 'active' ELSE 'inactive' END, '', 0, p.created_at
		FROM store_products sp JOIN products p ON p.id = sp.product_id
		WHERE sp.store_id = $1 AND ($2::timestamptz IS NULL OR (p.created_at, p.id) < ($2, $3::text))
		ORDER BY p.created_at DESC, p.id DESC LIMIT $4`
	if orders {
		query = `SELECT id, order_number, status, payment_status, payable_amount, created_at
			FROM orders WHERE store_id = $1 AND ($2::timestamptz IS NULL OR (created_at, id) < ($2, $3::text))
			ORDER BY created_at DESC, id DESC LIMIT $4`
	}
	rows, err := r.db.QueryContext(ctx, query, id, after, afterID, limit+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var row AdminStoreActivityRow
		if err := rows.Scan(&row.ID, &row.Title, &row.Status, &row.PaymentStatus, &row.Amount, &row.CreatedAt); err != nil {
			return page, err
		}
		page.Items = append(page.Items, row)
	}
	if err := rows.Err(); err != nil {
		return page, err
	}
	if len(page.Items) > limit {
		page.Items = page.Items[:limit]
		last := page.Items[limit-1]
		page.NextCursor = EncodeCreatedAtCursor(last.CreatedAt, last.ID)
		page.HasMore = true
	}
	return page, nil
}

func (r *AdminRepository) ListStoreDirectory(ctx context.Context, ownerType, status, search string, opts ListPageOptions) (ListPage[AdminStoreDirectoryRow], error) {
	limit := NormalizeListLimit(opts.Limit)
	page := ListPage[AdminStoreDirectoryRow]{Items: []AdminStoreDirectoryRow{}, Limit: limit}
	var cursorAt *time.Time
	var cursorID string
	if opts.Cursor != "" {
		at, id, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return page, err
		}
		cursorAt, cursorID = &at, id
	}
	_, term := catalogpage.SearchMatchForms(search)
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, name, slug, owner_name, owner_type, status, created_at
		FROM stores
		WHERE ($1 = '' OR owner_type = $1) AND ($2 = '' OR status = $2)
		  AND ($3 = '' OR strpos(translate(lower(name), 'يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩ ‌', 'یک01234567890123456789'), lower($3)) > 0
		       OR strpos(lower(slug), lower($3)) > 0
		       OR strpos(translate(lower(owner_name), 'يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩ ‌', 'یک01234567890123456789'), lower($3)) > 0)
		  AND ($4::timestamptz IS NULL OR (created_at, id) < ($4, $5::text))
		ORDER BY created_at DESC, id DESC LIMIT $6`, ownerType, status, term, cursorAt, cursorID, limit+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var row AdminStoreDirectoryRow
		if err := rows.Scan(&row.ID, &row.Name, &row.Slug, &row.OwnerName, &row.OwnerType, &row.Status, &row.CreatedAt); err != nil {
			return page, err
		}
		page.Items = append(page.Items, row)
	}
	if err := rows.Err(); err != nil {
		return page, err
	}
	if len(page.Items) > limit {
		page.Items = page.Items[:limit]
		last := page.Items[limit-1]
		page.NextCursor = EncodeCreatedAtCursor(last.CreatedAt, last.ID)
		page.HasMore = true
	}
	return page, nil
}
