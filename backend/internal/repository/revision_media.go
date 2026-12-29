package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/lib/pq"
	"strings"
)

var (
	ErrModelRemoval    = errors.New("مدل پیش‌فرض، دارای موجودی یا دارای سابقهٔ انبار و سفارش قابل حذف نیست. در صورت نیاز مدل را غیرفعال کنید.")
	ErrModelAddition   = errors.New("نام، قیمت یا ترکیب مدل جدید معتبر نیست. ترکیب تکراری یا خارج از ویژگی‌های کالا مجاز نیست.")
	ErrRevisionGallery = errors.New("تصاویر را بررسی کنید. کالا باید ۱ تا ۸ تصویر و هر مدل حداکثر ۴ تصویر داشته باشد.")
)

type revisionMedia struct {
	Name      string            `json:"name"`
	Selection map[string]string `json:"selection"`
	Images    []string          `json:"images"`
	Stock     int               `json:"stock"`
	Price     *int64            `json:"supplierBaseCost"`
}

func (a ProductAmendment) RequiresInventory() bool {
	var d revisionMedia
	return strings.HasSuffix(a.Operation, "/add") && json.Unmarshal(a.Changes, &d) == nil && d.Stock != 0
}

func (r *SupplierRepository) ApplyRevisionMedia(ctx context.Context, supplier string, a ProductAmendment) error {
	tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx)
	if !ok {
		return ErrInvalidApprovalDecision
	}
	var d revisionMedia
	if json.Unmarshal(a.Changes, &d) != nil {
		return ErrInvalidProductDetails
	}
	parts := strings.Split(a.Operation, "/")
	var variant string
	if len(parts) == 3 {
		variant = parts[1]
	}
	switch parts[len(parts)-1] {
	case "remove":
		// Empty inventory projections are created even for never-stocked models.
		// Referential constraints protect any actual movements, orders and returns.
		_, err := tx.ExecContext(ctx, `DELETE FROM inventory_balances WHERE product_id=$1 AND variant_id=$2 AND quantity=0`, a.Product, variant)
		if err == nil {
			var id string
			err = tx.QueryRowContext(ctx, `DELETE FROM product_variants WHERE product_id=$1 AND id=$2 AND NOT is_default AND stock=0 RETURNING id`, a.Product, variant).Scan(&id)
		}
		var pg *pq.Error
		if errors.Is(err, sql.ErrNoRows) || errors.As(err, &pg) && pg.Code == "23503" {
			return ErrModelRemoval
		}
		if err != nil {
			return err
		}
		_, err = tx.ExecContext(ctx, `DELETE FROM product_canonical_attribute_values f USING products p WHERE f.product_id=p.id AND p.id=$1 AND p.schema_version=2`, a.Product)
		if err != nil {
			return err
		}
		return syncProductCanonicalFacetsV2Tx(ctx, tx, a.Product)
	case "add":
		d.Name = strings.TrimSpace(d.Name)
		if d.Name == "" || len([]rune(d.Name)) > 100 || d.Stock < 0 || d.Stock > 2147483647 || d.Price != nil && (*d.Price <= 0 || *d.Price > 9007199254740991) {
			return ErrModelAddition
		}
		var tracked, duplicate bool
		var fallback int64
		if err := tx.QueryRowContext(ctx, `SELECT coalesce(schema_version,1)=2,supplier_base_cost,EXISTS(SELECT FROM product_variants WHERE product_id=$1 AND lower(variant_name)=lower($2)) FROM products WHERE id=$1`, a.Product, d.Name).Scan(&tracked, &fallback, &duplicate); err != nil {
			return err
		}
		if duplicate {
			return ErrModelAddition
		}
		if tracked {
			// Validate inherited prices at their effective cost, then preserve NULL inheritance.
			cost := d.Price
			if cost == nil {
				cost = &fallback
			}
			_, err := r.createProductVariantsV2(ctx, supplier, a.Product, []SupplierProductVariant{{ID: variant, Selection: d.Selection, Stock: d.Stock, IsActive: true, SupplierBaseCost: cost}})
			if err != nil {
				return ErrModelAddition
			}
		} else {
			if d.Stock != 0 {
				return ErrModelAddition
			}
			v, err := r.CreateProductVariant(ctx, supplier, a.Product, d.Name, d.Selection)
			if err != nil {
				return ErrModelAddition
			}
			variant = v.ID
		}
		if _, err := tx.ExecContext(ctx, `UPDATE product_variants SET variant_name=$3,supplier_base_cost=$4 WHERE product_id=$1 AND id=$2`, a.Product, variant, d.Name, d.Price); err != nil {
			return err
		}
	case "gallery":
		if d.Images == nil {
			return ErrRevisionGallery
		}
	default:
		return ErrInvalidProductDetails
	}
	return replaceRevisionGallery(ctx, tx, a.Product, variant, d.Images)
}

func replaceRevisionGallery(ctx context.Context, tx *sql.Tx, product, variant string, urls []string) error {
	if variant == "" && (len(urls) < 1 || len(urls) > 8) || variant != "" && len(urls) > 4 {
		return ErrRevisionGallery
	}
	query, id := supplierProductGalleryQuery, product
	if variant != "" {
		query, id = "SELECT id,image_url,sort_order FROM product_variant_images WHERE variant_id=$1 ORDER BY sort_order,created_at,id", variant
	}
	old, err := readSupplierGalleryImages(tx.QueryContext(ctx, query, id))
	if err != nil {
		return err
	}
	existing := map[string]bool{}
	for _, item := range old {
		existing[item.ImageURL] = true
	}
	if variant == "" && len(old) == 0 {
		var cover string
		if err = tx.QueryRowContext(ctx, "SELECT coalesce(image_url,'') FROM products WHERE id=$1", product).Scan(&cover); err != nil {
			return err
		}
		if cover != "" {
			existing[cover] = true
		}
	}
	seen := map[string]bool{}
	for _, url := range urls {
		file := strings.TrimSuffix(strings.TrimPrefix(url, "/static/uploads/products/"), ".webp")
		if seen[url] || !existing[url] && (!revisionModelID(file) || url != "/static/uploads/products/"+file+".webp") {
			return ErrRevisionGallery
		}
		seen[url] = true
	}
	if variant == "" {
		_, err = tx.ExecContext(ctx, "DELETE FROM product_images WHERE product_id=$1", product)
	} else {
		_, err = tx.ExecContext(ctx, "DELETE FROM product_variant_images WHERE variant_id=$1", variant)
	}
	if err != nil {
		return err
	}
	for i, u := range urls {
		if variant == "" {
			_, err = tx.ExecContext(ctx, "INSERT INTO product_images(product_id,image_url,sort_order) VALUES($1,$2,$3)", product, u, i)
		} else {
			_, err = tx.ExecContext(ctx, "INSERT INTO product_variant_images(variant_id,image_url,sort_order) VALUES($1,$2,$3)", variant, u, i)
		}
		if err != nil {
			return err
		}
	}
	if variant == "" {
		return syncSupplierGalleryCoverTx(ctx, tx, product)
	}
	return nil
}
