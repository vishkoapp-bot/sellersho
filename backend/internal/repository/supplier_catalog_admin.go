package repository

import (
	"context"
	"strings"
	"time"

	"github.com/drup/platform/internal/catalogpage"
)

type AdminSupplierCatalogProduct struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	Category  string    `json:"category"`
	Image     string    `json:"image"`
	SPN       *int64    `json:"spn,omitempty"`
	Active    bool      `json:"active"`
	Variants  int       `json:"variants"`
	CreatedAt time.Time `json:"createdAt"`
}

func (r *SupplierRepository) ListAdminSupplierCatalog(ctx context.Context, supplierID, status, search string, opts ListPageOptions) (ListPage[AdminSupplierCatalogProduct], error) {
	limit := NormalizeListLimit(opts.Limit)
	page := ListPage[AdminSupplierCatalogProduct]{Items: make([]AdminSupplierCatalogProduct, 0), Limit: limit}
	var cursorAt *time.Time
	var cursorID string
	if opts.Cursor != "" {
		at, id, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return page, err
		}
		cursorAt, cursorID = &at, id
	}
	_, term := catalogpage.SearchMatchForms(strings.TrimSpace(search))
	rows, err := r.db.QueryContext(ctx, `
		WITH selected AS (
		  SELECT p.id, p.title, p.category_slug, p.image_url, p.spn_number, p.is_active, p.created_at
		  FROM products p
		  WHERE p.supplier_id = $1 AND ($2 = 'all' OR p.is_active = ($2 = 'active'))
		    AND ($3 = '' OR strpos(translate(lower(p.title), 'يك۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩ ‌', 'یک01234567890123456789'), lower($3)) > 0
		         OR strpos(lower(p.id), lower($3)) > 0 OR p.spn_number::text = $3)
		    AND ($4::timestamptz IS NULL OR (p.created_at, p.id) < ($4, $5))
		  ORDER BY p.created_at DESC, p.id DESC LIMIT $6
		)
		SELECT p.id, p.title, COALESCE(c.title,p.category_slug,''), COALESCE(p.image_url,''), p.spn_number,
		       COALESCE(p.is_active,false), p.created_at,
		       (SELECT COUNT(*) FROM product_variants v WHERE v.product_id = p.id)
		FROM selected p LEFT JOIN categories c ON c.slug = p.category_slug
		ORDER BY p.created_at DESC, p.id DESC`, supplierID, status, term, cursorAt, cursorID, limit+1)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var product AdminSupplierCatalogProduct
		if err := rows.Scan(&product.ID, &product.Title, &product.Category, &product.Image, &product.SPN, &product.Active, &product.CreatedAt, &product.Variants); err != nil {
			return page, err
		}
		page.Items = append(page.Items, product)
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
