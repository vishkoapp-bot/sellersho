package catalogimport

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
)

// Store writes only source-owned, inactive catalogue drafts. Existing source
// mappings are deliberately not used to overwrite product fields: a human may
// have curated them after import.
type Store struct{ DB *sql.DB }

type Result struct {
	ProductID string
	Created   bool
	Skipped   bool
}

func (s Store) ImportDraft(ctx context.Context, categorySlug string, p Product) (Result, error) {
	if s.DB == nil {
		return Result{}, errors.New("catalog import DB is nil")
	}
	if err := p.Validate(); err != nil {
		return Result{}, err
	}
	categorySlug = strings.TrimSpace(categorySlug)
	if categorySlug == "" {
		return Result{}, errors.New("target category slug is required")
	}
	price, err := PriceToman(p.Price, p.PriceCurrency)
	if err != nil && p.Price != nil {
		return Result{}, err
	}
	if price == nil {
		zero := int64(0)
		price = &zero
	}
	payload := json.RawMessage(p.Raw)
	hash := p.ContentHash()
	id := "dkp-" + p.SourceProductID
	slug := "digikala-" + p.SourceProductID
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{})
	if err != nil {
		return Result{}, err
	}
	defer func() { _ = tx.Rollback() }()
	var existing string
	err = tx.QueryRowContext(ctx, `SELECT product_id FROM product_external_sources WHERE source=$1 AND source_product_id=$2`, DigikalaSource, p.SourceProductID).Scan(&existing)
	if err == nil {
		_, err = tx.ExecContext(ctx, `UPDATE product_external_sources SET source_url=$1, source_category_id=$2, source_payload=$3, content_hash=$4, last_seen_at=NOW() WHERE product_id=$5`, p.SourceURL, p.SourceCategory, payload, hash, existing)
		if err != nil {
			return Result{}, err
		}
		if err = tx.Commit(); err != nil {
			return Result{}, err
		}
		return Result{ProductID: existing, Skipped: true}, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Result{}, err
	}
	var collision string
	err = tx.QueryRowContext(ctx, `SELECT id FROM products WHERE id=$1 OR slug=$2 LIMIT 1`, id, slug).Scan(&collision)
	if err == nil {
		return Result{}, fmt.Errorf("refusing to overwrite pre-existing product %q", collision)
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return Result{}, err
	}
	var categoryOK bool
	if err = tx.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM categories WHERE slug=$1 AND is_active=true)`, categorySlug).Scan(&categoryOK); err != nil {
		return Result{}, err
	}
	if !categoryOK {
		return Result{}, fmt.Errorf("active target category %q does not exist", categorySlug)
	}
	specs, err := json.Marshal(p.Specifications)
	if err != nil {
		return Result{}, err
	}
	cover := ""
	if len(p.ImageURLs) > 0 {
		cover = p.ImageURLs[0]
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO products (id,title,slug,category_slug,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,specs,description,brand,is_active) VALUES ($1,$2,$3,$4,$5,0,0,TRUE,0,$6,$7,$8,$9,FALSE)`, id, p.Title, slug, categorySlug, *price, cover, specs, p.Description, p.Brand)
	if err != nil {
		return Result{}, err
	}
	for index, image := range p.ImageURLs {
		if _, err = tx.ExecContext(ctx, `INSERT INTO product_images(product_id,image_url,sort_order) VALUES($1,$2,$3)`, id, image, index); err != nil {
			return Result{}, err
		}
	}
	if err = s.insertVariants(ctx, tx, id, p); err != nil {
		return Result{}, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO product_external_sources(product_id,source,source_product_id,source_url,source_category_id,source_payload,content_hash) VALUES($1,$2,$3,$4,$5,$6,$7)`, id, DigikalaSource, p.SourceProductID, p.SourceURL, p.SourceCategory, payload, hash)
	if err != nil {
		return Result{}, err
	}
	if err = tx.Commit(); err != nil {
		return Result{}, err
	}
	return Result{ProductID: id, Created: true}, nil
}

func (s Store) insertVariants(ctx context.Context, tx *sql.Tx, productID string, p Product) error {
	variants := p.Variants
	if len(variants) == 0 {
		variants = []Variant{{SourceVariantID: "product-" + p.SourceProductID, Title: "پیش‌فرض", Attributes: map[string]string{}, Price: p.Price, PriceCurrency: p.PriceCurrency, Raw: p.Raw}}
	}
	for i, v := range variants {
		attrs, err := json.Marshal(v.Attributes)
		if err != nil {
			return err
		}
		sourceRaw := v.Raw
		if len(sourceRaw) == 0 {
			sourceRaw = []byte(`{}`)
		}
		variantID := uuid.New()
		spnc := sourceSPNC(productID, v.SourceVariantID)
		name := strings.TrimSpace(v.Title)
		if name == "" {
			name = "پیش‌فرض"
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO product_variants(id,product_id,spnc,variant_name,attributes,is_default,stock,is_active) VALUES($1,$2,$3,$4,$5,$6,0,FALSE)`, variantID, productID, spnc, name, attrs, i == 0)
		if err != nil {
			return err
		}
		sum := sha256.Sum256(sourceRaw)
		_, err = tx.ExecContext(ctx, `INSERT INTO product_variant_external_sources(variant_id,source,source_variant_id,source_payload,content_hash) VALUES($1,$2,$3,$4,$5)`, variantID, DigikalaSource, v.SourceVariantID, sourceRaw, hex.EncodeToString(sum[:]))
		if err != nil {
			return err
		}
	}
	return nil
}

func sourceSPNC(productID, variantID string) string {
	sum := sha256.Sum256([]byte(productID + "\x00" + variantID))
	return strings.ToUpper(hex.EncodeToString(sum[:4]))
}
