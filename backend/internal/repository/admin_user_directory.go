package repository

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/phone"
	"github.com/google/uuid"
	"github.com/lib/pq"
)

type AdminDirectoryUser struct {
	ID           string    `json:"id"`
	FullName     string    `json:"fullName"`
	Mobile       string    `json:"mobile"`
	Role         string    `json:"role"`
	IsActive     bool      `json:"isActive"`
	CreatedAt    time.Time `json:"createdAt"`
	Capabilities []string  `json:"capabilities"`
}

type AdminDirectoryPage struct {
	ListPage[AdminDirectoryUser]
	Total *int64 `json:"total,omitempty"`
}

type AdminDirectoryMembership struct {
	Capability string    `json:"capability"`
	Status     string    `json:"status"`
	Source     string    `json:"source"`
	GrantedAt  time.Time `json:"grantedAt"`
}

type AdminDirectoryStore struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	Slug            string    `json:"slug"`
	OwnerName       string    `json:"ownerName"`
	OwnerPhone      string    `json:"ownerPhone"`
	Description     string    `json:"description"`
	Plan            string    `json:"plan"`
	ProductCount    int       `json:"productCount"`
	Status          string    `json:"status"`
	CreatedAt       time.Time `json:"createdAt"`
	ContractVersion int       `json:"contractVersion"`
}

type AdminDirectorySupplier struct {
	ID              string    `json:"id"`
	Name            string    `json:"name"`
	City            string    `json:"city"`
	Description     string    `json:"description"`
	ProductCount    int       `json:"productCount"`
	DirectShipping  bool      `json:"directShipping"`
	Status          string    `json:"status"`
	CreatedAt       time.Time `json:"createdAt"`
	ContractVersion int       `json:"contractVersion"`
}

type AdminDirectoryProfile struct {
	AdminDirectoryUser
	Email       string                     `json:"email"`
	Username    string                     `json:"username"`
	Memberships []AdminDirectoryMembership `json:"memberships"`
	Stores      []AdminDirectoryStore      `json:"stores"`
	Suppliers   []AdminDirectorySupplier   `json:"suppliers"`
}

// Apply the same letter and digit substitutions to the stored values and queries.
const directoryVariants = "يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩"
const directoryNormalized = "یک01234567890123456789"

var directorySearchReplacer = func() *strings.Replacer {
	var pairs []string
	normalized := []rune(directoryNormalized)
	for i, variant := range []rune(directoryVariants) {
		pairs = append(pairs, string(variant), string(normalized[i]))
	}
	return strings.NewReplacer(pairs...)
}()

func (r *AdminRepository) ListDirectoryUsers(ctx context.Context, search, role, status string, opts ListPageOptions) (AdminDirectoryPage, error) {
	limit := NormalizeListLimit(opts.Limit)
	page := AdminDirectoryPage{ListPage: ListPage[AdminDirectoryUser]{Items: []AdminDirectoryUser{}, Limit: limit}}
	var after *time.Time
	var afterID uuid.UUID
	if opts.Cursor != "" {
		at, key, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return page, err
		}
		afterID, err = uuid.Parse(key)
		if err != nil {
			return page, errors.New("invalid cursor")
		}
		after = &at
	}
	search = directorySearchReplacer.Replace(strings.TrimSpace(search))
	if phone.IsValid(search) {
		search = phone.Normalize(search)
	}

	var items []byte
	err := r.db.QueryRowContext(ctx, `
		WITH matching AS NOT MATERIALIZED (
			SELECT u.id, u.full_name, u.mobile, u.role, u.is_active, u.created_at
			FROM users u
			WHERE ($3 = '' OR u.is_active = ($3 = 'active'))
			AND ($2 = '' OR (
				($2 <> 'super_admin' OR u.mobile = ANY($9::text[])) AND (
					($2 <> 'super_admin' AND u.role = $2) OR EXISTS (
						SELECT 1 FROM user_capabilities c
						WHERE c.user_id = u.id AND c.capability = $2 AND c.status = 'active'
					)
				)
			))
			AND ($1 = '' OR strpos(lower(translate(concat_ws(' ', u.full_name, u.mobile, u.email, u.username), $7, $8)), lower($1)) > 0
				OR EXISTS (SELECT 1 FROM stores s WHERE s.owner_user_id = u.id AND s.owner_type = 'dropshipper'
					AND strpos(lower(translate(concat_ws(' ', s.name, s.slug, s.owner_name), $7, $8)), lower($1)) > 0)
				OR EXISTS (SELECT 1 FROM suppliers p WHERE p.owner_user_id = u.id
					AND strpos(lower(translate(p.name, $7, $8)), lower($1)) > 0))
		), page AS (
			SELECT * FROM matching
			WHERE $4::timestamptz IS NULL OR (created_at, id) < ($4::timestamptz, $5::uuid)
			ORDER BY created_at DESC, id DESC LIMIT $6
		)
		SELECT CASE WHEN $4::timestamptz IS NULL THEN (SELECT count(*) FROM matching) END,
		       COALESCE(jsonb_agg(jsonb_build_object(
		          'id', u.id, 'fullName', u.full_name, 'mobile', u.mobile, 'role', u.role,
		          'isActive', u.is_active, 'createdAt', u.created_at, 'capabilities', ARRAY(
		              SELECT capability FROM user_capabilities c WHERE c.user_id = u.id AND c.status = 'active'
		                AND (c.capability <> 'super_admin' OR u.mobile = ANY($9::text[])) ORDER BY capability
		          )) ORDER BY u.created_at DESC, u.id DESC), '[]'::jsonb)
		FROM page u`, search, role, status, after, afterID, limit+1, directoryVariants, directoryNormalized, pq.Array(accesspolicy.SuperAdminMobiles())).Scan(&page.Total, &items)
	if err != nil {
		return page, err
	}
	if err := json.Unmarshal(items, &page.Items); err != nil {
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

func (r *AdminRepository) GetDirectoryProfile(ctx context.Context, userID uuid.UUID) (AdminDirectoryProfile, error) {
	var profile AdminDirectoryProfile
	var memberships, stores, suppliers []byte
	err := r.db.QueryRowContext(ctx, `
		SELECT u.id, u.full_name, u.mobile, u.role, u.is_active, u.created_at,
		       COALESCE(u.email, ''), COALESCE(u.username, ''),
		       COALESCE((SELECT jsonb_agg(jsonb_build_object(
		           'capability', c.capability, 'status', c.status, 'source', c.source_type, 'grantedAt', c.granted_at
		       ) ORDER BY c.capability) FROM user_capabilities c WHERE c.user_id = u.id
		           AND (c.capability <> 'super_admin' OR u.mobile = ANY($2::text[]))), '[]'::jsonb),
		       COALESCE((SELECT jsonb_agg(jsonb_build_object(
		           'id', s.id, 'name', s.name, 'slug', s.slug, 'ownerName', s.owner_name,
		           'ownerPhone', s.owner_phone, 'description', COALESCE(s.description, ''),
		           'plan', s.active_plan_id, 'productCount', (SELECT count(*) FROM store_products sp WHERE sp.store_id = s.id),
		           'status', s.status,
		           'createdAt', s.created_at, 'contractVersion', s.signed_contract_version
		       ) ORDER BY s.created_at DESC, s.id DESC) FROM stores s
		           WHERE s.owner_user_id = u.id AND s.owner_type = 'dropshipper'), '[]'::jsonb),
		       COALESCE((SELECT jsonb_agg(jsonb_build_object(
		           'id', p.id, 'name', p.name, 'city', p.warehouse_city,
		           'description', COALESCE(p.description, ''), 'productCount', (SELECT count(*) FROM products pr WHERE pr.supplier_id = p.id),
		           'directShipping', EXISTS (SELECT 1 FROM supplier_shipping_methods sm
		               WHERE sm.owner_user_id = u.id::text AND sm.method = 'direct' AND sm.status = 'enabled'),
		           'status', p.approval_status,
		           'createdAt', p.created_at, 'contractVersion', p.signed_contract_version
		       ) ORDER BY p.created_at DESC, p.id DESC) FROM suppliers p
		           WHERE p.owner_user_id = u.id), '[]'::jsonb)
		FROM users u WHERE u.id = $1`, userID, pq.Array(accesspolicy.SuperAdminMobiles())).Scan(
		&profile.ID, &profile.FullName, &profile.Mobile, &profile.Role, &profile.IsActive, &profile.CreatedAt,
		&profile.Email, &profile.Username, &memberships, &stores, &suppliers,
	)
	if err != nil {
		return profile, err
	}
	for _, value := range []struct {
		raw []byte
		dst any
	}{{memberships, &profile.Memberships}, {stores, &profile.Stores}, {suppliers, &profile.Suppliers}} {
		if err := json.Unmarshal(value.raw, value.dst); err != nil {
			return profile, err
		}
	}
	profile.Capabilities = []string{}
	for _, item := range profile.Memberships {
		if item.Status == "active" {
			profile.Capabilities = append(profile.Capabilities, item.Capability)
		}
	}
	return profile, nil
}
