package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"strings"

	"github.com/drup/platform/internal/domain"
	"github.com/lib/pq"
)

// Only supplier-editable catalog fields. Price, inventory, images and SKU
// operations use their dedicated validation and accounting paths.
type SupplierDetails struct {
	Title       string            `json:"title"`
	Brand       string            `json:"brand"`
	Barcode     string            `json:"barcode"`
	Category    string            `json:"categorySlug"`
	Niches      []string          `json:"nicheIds"`
	Warranty    string            `json:"warranty"`
	Description string            `json:"description"`
	Original    bool              `json:"isOriginal"`
	Weight      int               `json:"weightGrams"`
	Length      int               `json:"lengthMm"`
	Width       int               `json:"widthMm"`
	Height      int               `json:"heightMm"`
	PackLength  int               `json:"packagingLengthMm"`
	PackWidth   int               `json:"packagingWidthMm"`
	PackHeight  int               `json:"packagingHeightMm"`
	Preparation int               `json:"preparationDays"`
	Fulfillment string            `json:"fulfillmentMethod"`
	Specs       map[string]string `json:"specs"`
}

func readAmendmentDetails(ctx context.Context, q productQueries, supplier any, id string) (json.RawMessage, error) {
	var raw []byte
	err := q.QueryRowContext(ctx, `SELECT jsonb_build_object('title',title,'brand',coalesce(brand,''),'barcode',coalesce(barcode,''),'categorySlug',category_slug,
 'nicheIds',COALESCE((SELECT jsonb_agg(niche_id ORDER BY niche_id) FROM product_niches WHERE product_id=p.id),'[]'),
 'warranty',coalesce(supplier_warranty,''),'description',coalesce(description,''),'isOriginal',is_original,
 'weightGrams',coalesce(weight_grams,0),'lengthMm',coalesce(length_mm,0),'widthMm',coalesce(width_mm,0),'heightMm',coalesce(height_mm,0),
 'packagingLengthMm',coalesce(packaging_length_mm,0),'packagingWidthMm',coalesce(packaging_width_mm,0),'packagingHeightMm',coalesce(packaging_height_mm,0),
 'preparationDays',preparation_days,'fulfillmentMethod',fulfillment_method,'specs',coalesce(specs,'{}'))
 FROM products p WHERE id=$1 AND supplier_id IS NOT DISTINCT FROM $2::varchar`, id, supplier).Scan(&raw)
	return raw, err
}

func (r *SupplierRepository) ReadProductDetails(ctx context.Context, supplier, id string) (json.RawMessage, error) {
	return readAmendmentDetails(ctx, r.db, supplier, id)
}

func (r *SupplierRepository) ApplyProductDetails(ctx context.Context, supplier, id string, d SupplierDetails) error {
	tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx)
	if !ok {
		return ErrInvalidApprovalDecision
	}
	d.Title = strings.TrimSpace(d.Title)
	if d.Title == "" || len(d.Title) > 500 || len([]rune(d.Brand)) > 100 || len([]rune(strings.TrimSpace(d.Description))) < 30 || len(d.Niches) == 0 || d.Preparation < 1 || d.Preparation > 365 || d.Fulfillment != "warehouse" && d.Fulfillment != "supplier_direct" {
		return ErrInvalidProductDetails
	}
	for _, n := range []int{d.Weight, d.Length, d.Width, d.Height} {
		if n <= 0 || n > 2147483647 {
			return ErrInvalidProductDetails
		}
	}
	if d.PackLength != 0 || d.PackWidth != 0 || d.PackHeight != 0 {
		if d.PackLength <= 0 || d.PackWidth <= 0 || d.PackHeight <= 0 || d.PackLength > 2147483647 || d.PackWidth > 2147483647 || d.PackHeight > 2147483647 {
			return ErrInvalidProductDetails
		}
	}
	var count int
	if err := tx.QueryRowContext(ctx, "SELECT COUNT(*) FROM niches WHERE id=ANY($1) AND EXISTS (SELECT 1 FROM categories WHERE slug=$2)", pq.Array(d.Niches), d.Category).Scan(&count); err != nil {
		return err
	}
	if count != len(d.Niches) {
		return ErrInvalidProductDetails
	}
	if d.Specs == nil {
		d.Specs = map[string]string{}
	}
	for k, value := range d.Specs {
		if strings.TrimSpace(k) == "" || strings.TrimSpace(value) == "" {
			return ErrInvalidProductDetails
		}
	}
	var physicalChange bool
	if err := tx.QueryRowContext(ctx, `SELECT (weight_grams,length_mm,width_mm,height_mm) IS DISTINCT FROM ($2::int,$3::int,$4::int,$5::int) FROM products WHERE id=$1`, id, d.Weight, d.Length, d.Width, d.Height).Scan(&physicalChange); err != nil {
		return err
	}
	if physicalChange {
		if err := invalidatePendingPhysicalReservationsTx(ctx, tx, id, ""); err != nil {
			return err
		}
	}
	specs, _ := json.Marshal(d.Specs)
	_, err := tx.ExecContext(ctx, `UPDATE products SET title=$3,brand=$4,barcode=NULLIF($5,''),category_slug=$6,supplier_warranty=$7,description=$8,is_original=$9,
 weight_grams=$10,length_mm=$11,width_mm=$12,height_mm=$13,packaging_length_mm=NULLIF($14,0),packaging_width_mm=NULLIF($15,0),packaging_height_mm=NULLIF($16,0),
 preparation_days=$17,fulfillment_method=$18,specs=$19,updated_at=now() WHERE id=$1 AND supplier_id IS NOT DISTINCT FROM NULLIF($2,'')`, id, supplier, d.Title, d.Brand, d.Barcode, d.Category, d.Warranty, d.Description, d.Original, d.Weight, d.Length, d.Width, d.Height, d.PackLength, d.PackWidth, d.PackHeight, d.Preparation, d.Fulfillment, string(specs))
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, "DELETE FROM product_niches WHERE product_id=$1", id); err != nil {
		return err
	}
	_, err = tx.ExecContext(ctx, "INSERT INTO product_niches(product_id,niche_id) SELECT $1,unnest($2::varchar[])", id, pq.Array(d.Niches))
	return err
}

func (r *SupplierRepository) ApplyProductAvailability(ctx context.Context, supplier, id string, active bool) error {
	tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx)
	if !ok {
		return ErrInvalidApprovalDecision
	}
	result, err := tx.ExecContext(ctx, `UPDATE products SET is_active=$3,updated_at=now() WHERE id=$1 AND supplier_id=$2 AND is_active<>$3`, id, supplier, active)
	if err != nil {
		return err
	}
	if n, _ := result.RowsAffected(); n != 1 {
		return ErrAmendmentStale
	}
	return nil
}

type ModelDetails struct {
	Name     string `json:"name"`
	Active   *bool  `json:"active"`
	Default  bool   `json:"isDefault"`
	Shipping string `json:"shippingClass"`
	Tax      string `json:"taxClass"`
}

func (r *SupplierRepository) ApplyModelDetails(ctx context.Context, supplier, product, variant string, d ModelDetails) error {
	tx, ok := ctx.Value(productWriteKey{}).(*sql.Tx)
	if !ok {
		return ErrInvalidApprovalDecision
	}
	d.Name = strings.TrimSpace(d.Name)
	if d.Name == "" || len([]rune(d.Name)) > 100 || d.Active == nil || d.Default && !*d.Active || d.Shipping != "" && !domain.ValidShippingClass(d.Shipping) || d.Tax != "" && !domain.ValidTaxClass(d.Tax) {
		return ErrInvalidProductDetails
	}
	var wasDefault bool
	err := tx.QueryRowContext(ctx, `SELECT v.is_default FROM product_variants v JOIN products p ON p.id=v.product_id WHERE p.supplier_id=$1 AND p.id=$2 AND v.id=$3 FOR UPDATE OF v`, supplier, product, variant).Scan(&wasDefault)
	if err != nil {
		return err
	}
	if wasDefault && !d.Default {
		return ErrInvalidProductDetails
	}
	if d.Default && !wasDefault {
		if _, err = tx.ExecContext(ctx, "UPDATE product_variants SET is_default=false WHERE product_id=$1 AND is_default", product); err != nil {
			return err
		}
	}
	_, err = tx.ExecContext(ctx, `UPDATE product_variants SET variant_name=$3,is_active=$4,is_default=$5,shipping_class=NULLIF($6,''),tax_class=NULLIF($7,'') WHERE product_id=$1 AND id=$2`, product, variant, d.Name, *d.Active, d.Default, d.Shipping, d.Tax)
	return err
}
