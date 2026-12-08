package repository

import (
	"context"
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
