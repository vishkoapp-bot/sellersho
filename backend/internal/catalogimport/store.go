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

// Store writes externally-sourced catalogue records. Existing source mappings
// are deliberately not used to overwrite product fields: a human may have
// curated them after import.
type Store struct{ DB *sql.DB }

type Result struct {
	ProductID string
	Created   bool
	Promoted  bool
	Skipped   bool
}

// ImportOptions makes publication an explicit import-time decision. The
// default remains an inactive draft so a bulk validation run cannot make a
// catalogue item public accidentally.
type ImportOptions struct {
	// PublishFromCentralCatalog makes the central store the owner of the
	// record (supplier_id remains NULL) and makes the item visible in the
	// public catalogue. It never fabricates inventory: every imported SKU is
	// tracked at zero until a real warehouse receipt is registered.
	PublishFromCentralCatalog bool
}

type importPlan struct {
	productCost   int64
	productActive bool
	variantActive bool
}

// planImport keeps the two import contracts deliberately separate. A source
// price is required for a public item because price zero is not a meaningful
// customer-facing offer. It is stored as the central catalogue's reference
// cost; the existing central pricing engine owns the final public price.
func planImport(p Product, options ImportOptions) (importPlan, error) {
	if !options.PublishFromCentralCatalog {
		return importPlan{}, nil
	}
	price, err := PriceToman(p.Price, p.PriceCurrency)
	if err != nil {
		return importPlan{}, err
	}
	if price == nil || *price <= 0 {
		return importPlan{}, errors.New("a positive labelled source price is required to publish centrally")
	}
	return importPlan{productCost: *price, productActive: true, variantActive: true}, nil
}

func (s Store) ImportDraft(ctx context.Context, categorySlug string, p Product) (Result, error) {
	return s.Import(ctx, categorySlug, p, ImportOptions{})
}

// ImportCentralPublished publishes a source record as a central-catalogue
// item, not as another supplier's product. It intentionally does not create
// stock, a warehouse origin, or a supplier relationship.
func (s Store) ImportCentralPublished(ctx context.Context, categorySlug string, p Product) (Result, error) {
	return s.Import(ctx, categorySlug, p, ImportOptions{PublishFromCentralCatalog: true})
}

func (s Store) Import(ctx context.Context, categorySlug string, p Product, options ImportOptions) (Result, error) {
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
	plan, err := planImport(p, options)
	if err != nil {
		return Result{}, err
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
		promoted := false
		if options.PublishFromCentralCatalog {
			promoted, err = s.promoteCentralSourceDraft(ctx, tx, existing, p, plan)
			if err != nil {
				return Result{}, err
			}
		}
		_, err = tx.ExecContext(ctx, `UPDATE product_external_sources SET source_url=$1, source_category_id=$2, source_payload=$3, content_hash=$4, last_seen_at=NOW() WHERE product_id=$5`, p.SourceURL, p.SourceCategory, payload, hash, existing)
		if err != nil {
			return Result{}, err
		}
		if err = tx.Commit(); err != nil {
			return Result{}, err
		}
		return Result{ProductID: existing, Promoted: promoted, Skipped: !promoted}, nil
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
	_, err = tx.ExecContext(ctx, `INSERT INTO products (id,title,slug,category_slug,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,specs,description,brand,is_active) VALUES ($1,$2,$3,$4,$5,$6,0,TRUE,0,$7,$8,$9,$10,$11)`, id, p.Title, slug, categorySlug, *price, plan.productCost, cover, specs, p.Description, p.Brand, plan.productActive)
	if err != nil {
		return Result{}, err
	}
	for index, image := range p.ImageURLs {
		if _, err = tx.ExecContext(ctx, `INSERT INTO product_images(product_id,image_url,sort_order) VALUES($1,$2,$3)`, id, image, index); err != nil {
			return Result{}, err
		}
	}
	if err = s.insertVariants(ctx, tx, id, p, options, plan); err != nil {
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

func (s Store) insertVariants(ctx context.Context, tx *sql.Tx, productID string, p Product, options ImportOptions, plan importPlan) error {
	variants := sourceVariants(p)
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
		variantCost, costErr := centralVariantCost(v, plan, options)
		if costErr != nil {
			return costErr
		}
		_, err = tx.ExecContext(ctx, `INSERT INTO product_variants(id,product_id,spnc,variant_name,attributes,is_default,stock,supplier_base_cost,inventory_mode,is_active) VALUES($1,$2,$3,$4,$5,$6,0,$7,'tracked',$8)`, variantID, productID, spnc, name, attrs, i == 0, variantCost, plan.variantActive)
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

// promoteCentralSourceDraft can only activate the importer-owned neutral
// draft shape. Any supplier association, existing price, or visibility means
// a person has already taken ownership of the record, so the import leaves it
// untouched instead of overwriting a curated product.
func (s Store) promoteCentralSourceDraft(ctx context.Context, tx *sql.Tx, productID string, p Product, plan importPlan) (bool, error) {
	var eligible bool
	if err := tx.QueryRowContext(ctx, `SELECT supplier_id IS NULL AND NOT is_active AND supplier_base_cost=0 FROM products WHERE id=$1 FOR UPDATE`, productID).Scan(&eligible); err != nil {
		return false, err
	}
	if !eligible {
		return false, nil
	}
	for _, v := range sourceVariants(p) {
		cost, err := centralVariantCost(v, plan, ImportOptions{PublishFromCentralCatalog: true})
		if err != nil {
			return false, err
		}
		result, err := tx.ExecContext(ctx, `UPDATE product_variants v
			SET supplier_base_cost=$1, inventory_mode='tracked', is_active=TRUE
			FROM product_variant_external_sources source
			WHERE source.variant_id=v.id AND v.product_id=$2 AND source.source=$3 AND source.source_variant_id=$4`, cost, productID, DigikalaSource, v.SourceVariantID)
		if err != nil {
			return false, err
		}
		updated, err := result.RowsAffected()
		if err != nil {
			return false, err
		}
		if updated != 1 {
			return false, fmt.Errorf("refusing to publish source draft %q: expected variant %q was changed or missing", productID, v.SourceVariantID)
		}
	}
	result, err := tx.ExecContext(ctx, `UPDATE products SET original_price=$1, supplier_base_cost=$2, is_active=TRUE, updated_at=NOW() WHERE id=$3 AND supplier_id IS NULL AND NOT is_active AND supplier_base_cost=0`, plan.productCost, plan.productCost, productID)
	if err != nil {
		return false, err
	}
	updated, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if updated != 1 {
		return false, errors.New("source draft changed while being promoted")
	}
	return true, nil
}

func sourceVariants(p Product) []Variant {
	if len(p.Variants) > 0 {
		return p.Variants
	}
	return []Variant{{SourceVariantID: "product-" + p.SourceProductID, Title: "پیش‌فرض", Attributes: map[string]string{}, Price: p.Price, PriceCurrency: p.PriceCurrency, Raw: p.Raw}}
}

func centralVariantCost(v Variant, plan importPlan, options ImportOptions) (int64, error) {
	if !options.PublishFromCentralCatalog {
		return 0, nil
	}
	cost, err := PriceToman(v.Price, v.PriceCurrency)
	if err != nil {
		return 0, err
	}
	if cost == nil {
		return plan.productCost, nil
	}
	if *cost <= 0 {
		return 0, fmt.Errorf("variant %q needs a positive labelled source price for central publication", v.SourceVariantID)
	}
	return *cost, nil
}

func sourceSPNC(productID, variantID string) string {
	sum := sha256.Sum256([]byte(productID + "\x00" + variantID))
	return strings.ToUpper(hex.EncodeToString(sum[:4]))
}
