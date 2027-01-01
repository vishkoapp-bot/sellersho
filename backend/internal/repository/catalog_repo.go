package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/drup/platform/internal/domain"
	"github.com/lib/pq"
)

// CatalogRepository handles data queries for products, categories, and niches
type CatalogRepository struct {
	db *sql.DB
}

func NewCatalogRepository(db *sql.DB) *CatalogRepository {
	return &CatalogRepository{db: db}
}

// ProductFilter defines filtering parameters for catalog search and listing.
// Brand is an EXACT match (D41), never partial. List queries always
// restrict to active products (D42); detail queries do not.
type ProductFilter struct {
	CategorySlug string
	NicheSlug    string
	Brand        string
	IsOriginal   *bool
	InStockOnly  bool
	Search       string
	SortBy       string // 'featured' | 'cheapest' | 'expensive' | 'discount'

	// StoreScoped restricts the listing to one dropshipper store's own
	// assortment: StoreProductIDs is the store's store_products set in
	// panel (position) order, exactly as exposed on the store DTO as
	// activeProductIds. B1(a) D42 REVERSAL: in this mode assortment
	// membership NO LONGER replaces the global is_active gate — a
	// product the seller picked for the store is listable for that
	// store only while its global catalog row is active; a deactivated
	// assortment product is hidden from every public list. The
	// default ordering is the assortment order. An empty
	// StoreProductIDs yields an empty list, never the catalog.
	StoreScoped     bool
	StoreProductIDs []string
}

// notSuspendedSupplierClause hides every product whose supplier is in
// the 'suspended' approval state (gap 12). It is a NOT EXISTS, never a
// join, so the GROUP BY p.id row multiplicity is unchanged, and it
// fails OPEN for legacy products whose supplier_id has no suppliers
// row (no row -> no 'suspended' match -> product stays visible). The
// price-bounds surface does NOT read through GetProducts —
// GetCatalogPriceBoundsTx builds its own query (priceFilterParts)
// and applies this same clause directly, so it inherits the gate
// via the shared clause, not via the GetProducts path.
const notSuspendedSupplierClause = "NOT EXISTS (SELECT 1 FROM suppliers s WHERE s.id = p.supplier_id AND s.approval_status = 'suspended')"

// suppliersTableExists probes for the suppliers table the way the
// balance code probes its optional tables (to_regclass): production
// always has it, but a partial fixture database must degrade to the
// pre-suspension behaviour instead of erroring every catalog read.
func (r *CatalogRepository) suppliersTableExists(ctx context.Context) bool {
	var exists bool
	if err := r.db.QueryRowContext(ctx, `SELECT to_regclass('public.suppliers') IS NOT NULL`).Scan(&exists); err != nil {
		return false
	}
	return exists
}

// IsSupplierSuspended reports whether the given supplier is currently
// suspended. Used by the PUBLIC product-detail handlers to 404 a
// suspended supplier's product; GetProductByID itself stays ungated
// because order history, warehouse, admin and supplier reads use it.
func (r *CatalogRepository) IsSupplierSuspended(ctx context.Context, supplierID string) (bool, error) {
	if supplierID == "" {
		return false, nil
	}
	if !r.suppliersTableExists(ctx) {
		return false, nil
	}
	var suspended bool
	err := r.db.QueryRowContext(ctx, `
		SELECT EXISTS(SELECT 1 FROM suppliers WHERE id = $1 AND approval_status = 'suspended')`, supplierID).Scan(&suspended)
	if err != nil {
		return false, err
	}
	return suspended, nil
}

// Apply the same subtree before pagination, price refresh and aggregation.
// UNION terminates even for a malformed cycle. The direct match also supports
// legacy products whose slug has no corresponding category row.
func catalogCategoryPredicate(param string, hasCategories bool) string {
	direct := "p.category_slug=" + param
	if !hasCategories {
		return direct
	}
	return "(" + direct + ` OR p.category_slug IN (
		WITH RECURSIVE subtree(id, slug) AS (
			SELECT id, slug FROM categories WHERE slug=` + param + `
			UNION
			SELECT child.id, child.slug FROM categories child
			JOIN subtree parent ON child.parent_id=parent.id
		)
		SELECT slug FROM subtree
	))`
}

// GetProducts returns active reference products matching the filter with their assigned niche IDs.
// With filter.StoreScoped set it instead returns the named store's own
// assortment (see ProductFilter), with no other change to the query shape.
func (r *CatalogRepository) GetProducts(ctx context.Context, filter ProductFilter) ([]domain.Product, error) {
	var whereClauses []string
	var args []interface{}
	argIdx := 1

	if filter.CategorySlug != "" && filter.CategorySlug != "all" {
		whereClauses = append(whereClauses, catalogCategoryPredicate(fmt.Sprintf("$%d", argIdx), r.categoriesTableExists(ctx)))
		args = append(args, filter.CategorySlug)
		argIdx++
	}

	if filter.IsOriginal != nil {
		whereClauses = append(whereClauses, fmt.Sprintf("p.is_original = $%d", argIdx))
		args = append(args, *filter.IsOriginal)
		argIdx++
	}

	if filter.InStockOnly {
		whereClauses = append(whereClauses, catalogAvailableSQL)
	}

	// D42 list-only: the public list returns active products only.
	// Detail (GetProductByID/GetProductBySpn) deliberately has no
	// such condition: live returns 200 for inactive detail.
	// B1(a) D42 REVERSAL: the is_active gate applies in BOTH modes —
	// the old store-scoped exception (assortment membership as the
	// listing gate instead of the global flag) is removed, so a
	// deactivated assortment product is hidden here too. (This
	// legacy path has no live caller; it mirrors the priced and
	// candidate paths for consistency.)
	whereClauses = append(whereClauses, "p.is_active = TRUE")
	assortmentArg := 0
	if filter.StoreScoped {
		whereClauses = append(whereClauses, fmt.Sprintf("p.id = ANY($%d)", argIdx))
		args = append(args, pq.Array(filter.StoreProductIDs))
		assortmentArg = argIdx
		argIdx++
	}

	// Gap 12: a suspended supplier's products stop selling everywhere
	// the catalog lists them — scoped storefront assortments included
	// (assortment membership never resurrects a suspended supplier).
	// The clause is appended only when the suppliers table exists
	// (always in production; partial fixture DBs keep the old shape).
	if r.suppliersTableExists(ctx) {
		whereClauses = append(whereClauses, notSuspendedSupplierClause)
	}

	// D41 brand filter: EXACT match, never partial.
	if filter.Brand != "" {
		whereClauses = append(whereClauses, fmt.Sprintf("p.brand = $%d", argIdx))
		args = append(args, filter.Brand)
		argIdx++
	}

	// Batch 2, A1: same normalised title/description/brand/category
	// match and rank as the paged paths (buildSearchCondition), kept
	// for parity even though no live handler calls GetProducts.
	var searchRank string
	if filter.Search != "" {
		arg := func(value any) string {
			args = append(args, value)
			placeholder := fmt.Sprintf("$%d", argIdx)
			argIdx++
			return placeholder
		}
		hasCategories := r.categoriesTableExists(ctx)
		searchWhere, rank := buildSearchCondition(filter.Search, arg, hasCategories)
		whereClauses = append(whereClauses, searchWhere)
		searchRank = rank
	}

	if filter.NicheSlug != "" && filter.NicheSlug != "all" {
		whereClauses = append(whereClauses, fmt.Sprintf("p.id IN (SELECT pn.product_id FROM product_niches pn JOIN niches n ON pn.niche_id = n.id WHERE n.slug = $%d OR n.id = $%d)", argIdx, argIdx))
		args = append(args, filter.NicheSlug)
		argIdx++
	}

	whereSQL := ""
	if len(whereClauses) > 0 {
		whereSQL = " WHERE " + strings.Join(whereClauses, " AND ")
	}

	orderBySQL := " ORDER BY p.is_featured DESC, p.created_at DESC"
	if filter.StoreScoped && (filter.SortBy == "" || filter.SortBy == "featured") {
		// The seller arranged the assortment by position; keep that
		// order for the store's own listing instead of recency, which
		// would bury the store's older picks under newer catalog rows.
		orderBySQL = fmt.Sprintf(" ORDER BY array_position($%d::text[], p.id::text)", assortmentArg)
	}
	switch filter.SortBy {
	case "cheapest":
		orderBySQL = " ORDER BY p.supplier_base_cost ASC"
	case "expensive":
		orderBySQL = " ORDER BY p.supplier_base_cost DESC"
	case "discount":
		orderBySQL = " ORDER BY (p.original_price - p.supplier_base_cost) DESC"
	}
	// Batch 2, A1: rank leads on search pages (title above
	// brand/category above description-only).
	if filter.Search != "" {
		orderBySQL = " ORDER BY " + searchRank + " ASC," + strings.TrimPrefix(orderBySQL, " ORDER BY ")
	}

	query := fmt.Sprintf(`
		SELECT p.id, p.title, p.slug, COALESCE(p.category_slug, ''), COALESCE(p.supplier_id, ''), p.original_price,
		       p.supplier_base_cost, p.platform_margin, p.is_original, p.stock,
		       COALESCE(p.image_url, ''), COALESCE(p.description, ''), `+productWarehouseLabelSQL+`,
		       p.preparation_days, COALESCE(p.supplier_warranty, ''), p.is_featured, p.is_special_deal,
		       COALESCE(p.fulfillment_method, 'warehouse'),
		       COALESCE(p.supply_option, '1day'),
		       p.is_active, COALESCE(p.brand, ''), p.spn_number, p.specs,
		       p.length_mm, p.width_mm, p.height_mm, p.weight_grams,
		       COALESCE(to_jsonb(p)->>'product_type','legacy'), COALESCE((to_jsonb(p)->>'schema_version')::int,0), to_jsonb(p)->'attribute_schema',
		       COALESCE(ARRAY_AGG(pn.niche_id) FILTER (WHERE pn.niche_id IS NOT NULL), '{}') AS niche_ids,
		       COALESCE(p.shipping_class, 'standard'), COALESCE(p.tax_class, 'standard')
		FROM products p
		LEFT JOIN product_niches pn ON p.id = pn.product_id
		%s
		GROUP BY p.id
		%s
	`, whereSQL, orderBySQL)

	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("failed to query products: %w", err)
	}
	defer rows.Close()

	var products []domain.Product
	for rows.Next() {
		var p domain.Product
		var nicheIDs pq.StringArray
		var specsRaw []byte
		if err := scanProductRow(rows, &p, &nicheIDs, &specsRaw); err != nil {
			return nil, fmt.Errorf("failed to scan product: %w", err)
		}
		p.NicheIDs = []string(nicheIDs)
		p.Specs = parseProductSpecs(specsRaw)
		products = append(products, p)
	}

	return products, nil
}

// GetProductsByIDs loads full product rows for an explicit ID set (PERF-01:
// the paged list selects keys first, then loads only the page). The
// returned order is unspecified; callers restore the selected page order.
// IDs with no row are silently absent (concurrent delete between
// selection and load).
func (r *CatalogRepository) GetProductsByIDs(ctx context.Context, ids []string) ([]domain.Product, error) {
	return r.getProductsByIDsQ(ctx, r.db, ids)
}

func (r *CatalogRepository) getProductsByIDsQ(ctx context.Context, q catalogQuerier, ids []string) ([]domain.Product, error) {
	if len(ids) == 0 {
		return []domain.Product{}, nil
	}
	rows, err := q.QueryContext(ctx, `
		SELECT p.id, p.title, p.slug, COALESCE(p.category_slug, ''), COALESCE(p.supplier_id, ''), p.original_price,
		       p.supplier_base_cost, p.platform_margin, p.is_original, p.stock,
		       COALESCE(p.image_url, ''), COALESCE(p.description, ''), `+productWarehouseLabelSQL+`,
		       p.preparation_days, COALESCE(p.supplier_warranty, ''), p.is_featured, p.is_special_deal,
		       COALESCE(p.fulfillment_method, 'warehouse'),
		       COALESCE(p.supply_option, '1day'),
		       p.is_active, COALESCE(p.brand, ''), p.spn_number, p.specs,
		       p.length_mm, p.width_mm, p.height_mm, p.weight_grams,
		       COALESCE(to_jsonb(p)->>'product_type','legacy'), COALESCE((to_jsonb(p)->>'schema_version')::int,0), to_jsonb(p)->'attribute_schema',
		       COALESCE(ARRAY_AGG(pn.niche_id) FILTER (WHERE pn.niche_id IS NOT NULL), '{}') AS niche_ids,
		       COALESCE(p.shipping_class, 'standard'), COALESCE(p.tax_class, 'standard')
		FROM products p
		LEFT JOIN product_niches pn ON p.id = pn.product_id
		WHERE p.id = ANY($1)
		GROUP BY p.id
	`, pq.Array(ids))
	if err != nil {
		return nil, fmt.Errorf("failed to query products: %w", err)
	}
	defer rows.Close()

	var products []domain.Product
	for rows.Next() {
		var p domain.Product
		var nicheIDs pq.StringArray
		var specsRaw []byte
		if err := scanProductRow(rows, &p, &nicheIDs, &specsRaw); err != nil {
			return nil, fmt.Errorf("failed to scan product: %w", err)
		}
		p.NicheIDs = []string(nicheIDs)
		p.Specs = parseProductSpecs(specsRaw)
		products = append(products, p)
	}

	return products, rows.Err()
}

// Always resolve supplier pickup display text within the product owner.
// Stale snapshots (including IDs left by old imports) are not warehouse names.
// Keep the original ID for allocation, authorization, and provider requests.
// Live sellable lots take precedence over the configured origin: changing
// that setting does not physically transfer existing stock between sites.
const productWarehouseLabelSQL = `COALESCE((
 SELECT string_agg(DISTINCT COALESCE(sw.name,w.name),'، ' ORDER BY COALESCE(sw.name,w.name))
 FROM inventory_balances b
 LEFT JOIN supplier_warehouses sw ON b.location_type='supplier' AND sw.id=b.supplier_warehouse_id
   AND sw.supplier_id=p.supplier_id AND b.supplier_id=p.supplier_id AND sw.is_active
 LEFT JOIN warehouses w ON b.location_type IN ('warehouse','bin') AND w.id=b.warehouse_id AND w.is_active
 WHERE b.product_id=p.id AND b.status='sellable' AND b.quantity>0
),CASE
 WHEN p.fulfillment_method='supplier_direct' OR p.warehouse_name ~* '^(supplier-warehouse:|swh-)'
 THEN COALESCE((SELECT NULLIF(BTRIM(sw.name),'') FROM supplier_warehouses sw
   WHERE sw.supplier_id=p.supplier_id AND sw.is_active
     AND sw.id=COALESCE(NULLIF(p.origin_supplier_warehouse_id,''),REPLACE(p.warehouse_name,'supplier-warehouse:',''))),
   'انبار تأمین‌کننده')
 ELSE COALESCE(p.warehouse_name,'') END)`

// GetProductByID retrieves a single product by ID or Slug with associated niche IDs
func (r *CatalogRepository) GetProductByID(ctx context.Context, idOrSlug string) (*domain.Product, error) {
	query := `
		SELECT p.id, p.title, p.slug, COALESCE(p.category_slug, ''), p.supplier_id, p.original_price,
		       p.supplier_base_cost, p.platform_margin, p.is_original, p.stock,
		       COALESCE(p.image_url, ''), COALESCE(p.description, ''), ` + productWarehouseLabelSQL + `,
		       p.preparation_days, COALESCE(p.supplier_warranty, ''), p.is_featured, p.is_special_deal,
		       COALESCE(p.fulfillment_method, 'warehouse'),
		       COALESCE(p.supply_option, '1day'),
		       p.is_active, COALESCE(p.brand, ''), p.spn_number, p.specs,
		       p.length_mm, p.width_mm, p.height_mm, p.weight_grams,
		       COALESCE(to_jsonb(p)->>'product_type','legacy'), COALESCE((to_jsonb(p)->>'schema_version')::int,0), to_jsonb(p)->'attribute_schema',
		       COALESCE(ARRAY_AGG(pn.niche_id) FILTER (WHERE pn.niche_id IS NOT NULL), '{}') AS niche_ids,
		       COALESCE(p.shipping_class, 'standard'), COALESCE(p.tax_class, 'standard')
		FROM products p
		LEFT JOIN product_niches pn ON p.id = pn.product_id
		WHERE p.id = $1 OR p.slug = $1
		GROUP BY p.id
	`
	row := r.db.QueryRowContext(ctx, query, idOrSlug)

	var p domain.Product
	var nicheIDs pq.StringArray
	var specsRaw []byte
	if err := scanProductRow(row, &p, &nicheIDs, &specsRaw); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to query product by ID: %w", err)
	}
	p.NicheIDs = []string(nicheIDs)
	p.Specs = parseProductSpecs(specsRaw)
	return &p, nil
}

// ReserveInventoryHold keeps stock edits and captures from changing the projection
// until Redis records the hold. Order cancellation can still commit while Redis
// is working; the payment handler checks the order again after placing the hold.
func (r *CatalogRepository) ReserveInventoryHold(ctx context.Context, cache *RedisClient, orderID string, ref InventoryHoldRef, quantity int, deadline time.Time) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock_shared(`+stockReservationLockKey+`)`, ref.ProductID); err != nil {
		return err
	}

	var stock int
	if err := tx.QueryRowContext(ctx, `SELECT stock FROM products WHERE id=$1`, ref.ProductID).Scan(&stock); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrInsufficientInventory
		}
		return err
	}
	if ref.VariantID != "" {
		var variantStock int
		var mode string
		var active bool
		err := tx.QueryRowContext(ctx, `
			SELECT stock, COALESCE(inventory_mode,'legacy'), COALESCE(is_active,TRUE)
			FROM product_variants WHERE id=$1 AND product_id=$2
		`, ref.VariantID, ref.ProductID).Scan(&variantStock, &mode, &active)
		if errors.Is(err, sql.ErrNoRows) {
			return ErrInsufficientInventory
		}
		if err != nil {
			return err
		}
		if mode == "tracked" {
			if !active {
				return ErrInsufficientInventory
			}
			stock = variantStock
		}
	}
	demand, err := OnDemandOrigin(ctx, tx, ref.ProductID, ref.VariantID)
	if err != nil {
		return err
	}
	if demand.OnDemand {
		if !deadline.After(time.Now()) {
			return ErrPaymentExpired
		}
		return nil
	}
	return cache.HoldInventoryUntil(ctx, orderID, ref.ProductID, ref.VariantID, quantity, stock, deadline)
}

// GetCategoryProductCounts rolls each populated category up to its ancestors
// once, retaining empty categories and the catalog's visibility rules.
func (r *CatalogRepository) GetCategoryProductCounts(ctx context.Context) (map[string]int, error) {
	// Gap 12 predicate, same to_regclass guard as GetProducts.
	suspendedClause := ""
	if r.suppliersTableExists(ctx) {
		suspendedClause = `
			AND NOT EXISTS (SELECT 1 FROM suppliers s WHERE s.id = p.supplier_id AND s.approval_status = 'suspended')`
	}
	rows, err := r.db.QueryContext(ctx, `
		WITH RECURSIVE totals(id, parent_id, source_id, n) AS (
			SELECT c.id, c.parent_id, c.id, COUNT(p.id)
			FROM categories c
			JOIN products p ON p.category_slug = c.slug AND p.is_active = TRUE`+suspendedClause+`
			GROUP BY c.id, c.parent_id
			UNION
			SELECT c.id, c.parent_id, t.source_id, t.n
			FROM totals t JOIN categories c ON c.id=t.parent_id
		)
		SELECT c.id, COALESCE(SUM(t.n),0) FROM categories c
		LEFT JOIN totals t ON t.id=c.id GROUP BY c.id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var id string
		var n int
		if err := rows.Scan(&id, &n); err != nil {
			return nil, err
		}
		out[id] = n
	}
	return out, rows.Err()
}

// GetSupplierNameByID returns the public supplier name for a product's
// supplier id, or "" when unknown (FIX 4, live store-view parity).
func (r *CatalogRepository) GetSupplierNameByID(ctx context.Context, id string) (string, error) {
	if id == "" {
		return "", nil
	}
	var name string
	err := r.db.QueryRowContext(ctx, `SELECT name FROM suppliers WHERE id = $1`, id).Scan(&name)
	if err == sql.ErrNoRows {
		return "", nil
	}
	return name, err
}

// GetCategories returns ALL categories (D39): the live list has
// all 3,184 rows with exactly the 7 keys id/title/slug/iconName/
// gradient/imageUrl/parentId, INCLUDING the inactive cat-gold.
// TODO: whether the public list should eventually filter inactive
// categories is an open decision (live does not filter); this
// implementation follows confirmed live behaviour and does not
// silently filter. depth/sortOrder/children/isActive are NOT
// returned, matching live.
func (r *CatalogRepository) GetCategories(ctx context.Context) ([]domain.Category, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT id, title, slug, icon_name, COALESCE(gradient, ''), COALESCE(image_url, ''), parent_id FROM categories ORDER BY id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var categories []domain.Category
	for rows.Next() {
		var c domain.Category
		var parentID sql.NullString
		if err := rows.Scan(&c.ID, &c.Title, &c.Slug, &c.IconName, &c.Gradient, &c.ImageURL, &parentID); err != nil {
			return nil, err
		}
		if parentID.Valid {
			p := parentID.String
			c.ParentID = &p
		}
		categories = append(categories, c)
	}
	if counts, err := r.GetCategoryProductCounts(ctx); err == nil {
		for i := range categories {
			categories[i].ProductCount = counts[categories[i].ID]
		}
	}
	return categories, nil
}

// GetNiches returns the niches in the DB, optionally filtered by
// categorySlug (D44: the DB is the source of truth, not any
// hardcoded official list). The niche-auto -> digital mapping
// suspicion is left as-is (TODO, see Team 04 report).
func (r *CatalogRepository) GetNiches(ctx context.Context, categorySlug string) ([]domain.Niche, error) {
	query := `SELECT id, title, slug, category_slug, COALESCE(badge, ''), COALESCE(description, ''),
	 ARRAY(SELECT category_id FROM ` + nicheTopicRoots + ` roots(niche_id, category_id) WHERE niche_id=niches.id)
	 FROM niches`
	var rows *sql.Rows
	var err error

	if categorySlug != "" && categorySlug != "all" {
		query += " WHERE category_slug = $1 ORDER BY id ASC"
		rows, err = r.db.QueryContext(ctx, query, categorySlug)
	} else {
		query += " ORDER BY id ASC"
		rows, err = r.db.QueryContext(ctx, query)
	}

	if err != nil {
		return nil, err
	}
	defer rows.Close()

	niches := make([]domain.Niche, 0)
	for rows.Next() {
		var n domain.Niche
		if err := rows.Scan(&n.ID, &n.Title, &n.Slug, &n.CategorySlug, &n.Badge, &n.Description, pq.Array(&n.TopicRootCategoryIDs)); err != nil {
			return nil, err
		}
		niches = append(niches, n)
	}
	return niches, rows.Err()
}

// ---------------------------------------------------------------------------
// Team 04 live parity additions to CatalogRepository (D05/D28/D39/D40/
// D41/D42/D43/D46/D61). Appended by the Team 04 patch; the pre-existing
// methods above are edited only for the brand/is_active/columns changes
// noted in their own comments.
// ---------------------------------------------------------------------------

// productRowScanner is satisfied by both *sql.Row and *sql.Rows, so the
// list and detail queries share one scan order.
type productRowScanner interface {
	Scan(dest ...any) error
}

// scanProductRow scans one product row in the shared column order used
// by GetProducts and GetProductByID: the source columns, then
// is_active, brand, spn_number, specs, dimensions, then niche_ids.
// Specs arrive as raw JSONB and are decoded by the caller.
func scanProductRow(scanner productRowScanner, p *domain.Product, nicheIDs *pq.StringArray, specsRaw *[]byte) error {
	var schemaRaw []byte
	var supplierID sql.NullString
	err := scanner.Scan(
		&p.ID, &p.Title, &p.Slug, &p.CategorySlug, &supplierID, &p.OriginalPrice,
		&p.SupplierBaseCost, &p.PlatformMargin, &p.IsOriginal, &p.Stock,
		&p.ImageURL, &p.Description, &p.WarehouseName,
		&p.PreparationDays, &p.SupplierWarranty, &p.IsFeatured, &p.IsSpecialDeal,
		&p.FulfillmentMethod, &p.SupplyOption,
		&p.IsActive, &p.Brand, &p.SpnNumber, specsRaw,
		&p.LengthMM, &p.WidthMM, &p.HeightMM, &p.WeightGrams,
		&p.ProductType, &p.SchemaVersion, &schemaRaw,
		nicheIDs,
		&p.ShippingClass, &p.TaxClass,
	)
	if err != nil {
		return err
	}
	p.SupplierID = supplierID.String
	if len(schemaRaw) > 0 && string(schemaRaw) != "null" {
		if err = json.Unmarshal(schemaRaw, &p.ProductSchema); err != nil {
			return fmt.Errorf("invalid persisted product schema: %w", err)
		}
	}
	return nil
}

// parseProductSpecs decodes a specs JSONB value; a NULL, empty, or
// invalid value yields an empty object, never a null in the response.
func parseProductSpecs(raw []byte) map[string]interface{} {
	out := map[string]interface{}{}
	if len(raw) == 0 {
		return out
	}
	_ = json.Unmarshal(raw, &out)
	if out == nil {
		out = map[string]interface{}{}
	}
	return out
}

// GetVariantsByProductIDs returns variants for many products in one
// query (live binary symbol GetVariantsByProductIDs), ordered
// deterministically: defaults first, then oldest first, then id. The
// ordering is what DefaultVariantForResponse relies on (TODO U32 for
// the live fallback when no default exists).
func (r *CatalogRepository) GetVariantsByProductIDs(ctx context.Context, productIDs []string) (map[string][]domain.ProductVariant, error) {
	return r.getVariantsByProductIDsQ(ctx, r.db, productIDs)
}

func (r *CatalogRepository) getVariantsByProductIDsQ(ctx context.Context, q catalogQuerier, productIDs []string) (map[string][]domain.ProductVariant, error) {
	out := map[string][]domain.ProductVariant{}
	if len(productIDs) == 0 {
		return out, nil
	}
	// P1(c)/P2(b): sale + class columns ride with the variant row.
	// A loader that omits them silently drops sales.
	rows, err := q.QueryContext(ctx, `
		SELECT v.id, v.product_id, v.spnc, v.spnc_number, v.variant_name,
		       v.attributes, v.is_default, v.stock, v.supplier_base_cost,
		       COALESCE(to_jsonb(v)->'selection','{}'::jsonb), COALESCE(to_jsonb(v)->>'inventory_mode','legacy'), COALESCE((to_jsonb(v)->>'is_active')::boolean,TRUE), COALESCE(to_jsonb(v)->>'combination_key',''),
		       COALESCE((to_jsonb(v)->>'min_cart_qty')::int,1), (to_jsonb(v)->>'max_cart_qty')::int,
		       v.weight_grams, v.length_mm, v.width_mm, v.height_mm,
		       v.sale_price, v.sale_from, v.sale_to, v.shipping_class, v.tax_class,
		       COALESCE((
		         SELECT jsonb_agg(image_url ORDER BY sort_order ASC, created_at ASC)
		         FROM product_variant_images WHERE variant_id = v.id
		       ), '[]'::jsonb) AS variant_images
		FROM product_variants v
		WHERE v.product_id = ANY($1)
		ORDER BY v.product_id, v.is_default DESC, v.created_at ASC, v.id ASC
	`, pq.Array(productIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var v domain.ProductVariant
		var attrsRaw, selectionRaw, imagesRaw []byte
		var maxQty sql.NullInt32
		var spncNumber sql.NullInt32
		var cost sql.NullInt64
		var salePrice sql.NullInt64
		var saleFrom, saleTo sql.NullTime
		var shipClass, taxClass sql.NullString
		var weight, length, width, height sql.NullInt32
		if err := rows.Scan(&v.ID, &v.ProductID, &v.Spnc, &spncNumber, &v.Name, &attrsRaw, &v.IsDefault, &v.Stock, &cost, &selectionRaw, &v.InventoryMode, &v.IsActive, &v.CombinationKey, &v.MinCartQty, &maxQty, &weight, &length, &width, &height, &salePrice, &saleFrom, &saleTo, &shipClass, &taxClass, &imagesRaw); err != nil {
			return nil, err
		}
		if salePrice.Valid {
			s := salePrice.Int64
			v.SalePrice = &s
		}
		if saleFrom.Valid {
			f := saleFrom.Time
			v.SaleFrom = &f
		}
		if saleTo.Valid {
			t := saleTo.Time
			v.SaleTo = &t
		}
		if shipClass.Valid {
			s := shipClass.String
			v.ShippingClass = &s
		}
		if taxClass.Valid {
			s := taxClass.String
			v.TaxClass = &s
		}
		if weight.Valid {
			n := int(weight.Int32)
			v.WeightGrams = &n
		}
		if length.Valid {
			n := int(length.Int32)
			v.LengthMM = &n
		}
		if width.Valid {
			n := int(width.Int32)
			v.WidthMM = &n
		}
		if height.Valid {
			n := int(height.Int32)
			v.HeightMM = &n
		}
		if len(imagesRaw) > 0 {
			var imgs []string
			if err := json.Unmarshal(imagesRaw, &imgs); err == nil && len(imgs) > 0 {
				v.Images = imgs
			}
		}
		if spncNumber.Valid {
			n := int(spncNumber.Int32)
			v.SpncNumber = &n
		}
		if cost.Valid {
			c := cost.Int64
			v.SupplierBaseCost = &c
		}
		v.Selection = map[string]string{}
		if err = json.Unmarshal(selectionRaw, &v.Selection); err != nil {
			return nil, err
		}
		if maxQty.Valid {
			n := int(maxQty.Int32)
			v.MaxCartQty = &n
		}
		v.Attributes = parseProductSpecs(attrsRaw)
		out[v.ProductID] = append(out[v.ProductID], v)
	}
	return out, rows.Err()
}

// GetProductVariants returns one product's variants in repo order.
func (r *CatalogRepository) GetProductVariants(ctx context.Context, productID string) ([]domain.ProductVariant, error) {
	byProduct, err := r.GetVariantsByProductIDs(ctx, []string{productID})
	if err != nil {
		return nil, err
	}
	variants := byProduct[productID]
	if variants == nil {
		variants = []domain.ProductVariant{}
	}
	return variants, nil
}

// GetVariantsByProductIDsForStore is the P2(a) store-scoped variant
// load: the same rows/ordering as GetVariantsByProductIDs, minus
// variants the store explicitly hid in store_variant_visibility.
// Absence of a row = visible. When storeID is "" or "central" the
// unfiltered loader is used — the central store is never filtered.
// Every variant load on a store view must go through this path.
func (r *CatalogRepository) GetVariantsByProductIDsForStore(ctx context.Context, productIDs []string, storeID string) (map[string][]domain.ProductVariant, error) {
	return r.getVariantsByProductIDsForStoreQ(ctx, r.db, productIDs, storeID)
}

func (r *CatalogRepository) getVariantsByProductIDsForStoreQ(ctx context.Context, q catalogQuerier, productIDs []string, storeID string) (map[string][]domain.ProductVariant, error) {
	if storeID == "" || storeID == "central" {
		return r.getVariantsByProductIDsQ(ctx, q, productIDs)
	}
	out := map[string][]domain.ProductVariant{}
	if len(productIDs) == 0 {
		return out, nil
	}
	rows, err := q.QueryContext(ctx, `
		SELECT v.id, v.product_id, v.spnc, v.spnc_number, v.variant_name,
		       v.attributes, v.is_default, v.stock, v.supplier_base_cost,
		       COALESCE(to_jsonb(v)->'selection','{}'::jsonb), COALESCE(to_jsonb(v)->>'inventory_mode','legacy'), COALESCE((to_jsonb(v)->>'is_active')::boolean,TRUE), COALESCE(to_jsonb(v)->>'combination_key',''),
		       COALESCE((to_jsonb(v)->>'min_cart_qty')::int,1), (to_jsonb(v)->>'max_cart_qty')::int,
		       v.weight_grams, v.length_mm, v.width_mm, v.height_mm,
		       v.sale_price, v.sale_from, v.sale_to, v.shipping_class, v.tax_class,
		       COALESCE((
		         SELECT jsonb_agg(image_url ORDER BY sort_order ASC, created_at ASC)
		         FROM product_variant_images WHERE variant_id = v.id
		       ), '[]'::jsonb) AS variant_images
		FROM product_variants v
		LEFT JOIN store_variant_visibility svv
		  ON svv.variant_id = v.id AND svv.store_id = $2
		WHERE v.product_id = ANY($1)
		  AND svv.is_visible IS DISTINCT FROM FALSE
		ORDER BY v.product_id, v.is_default DESC, v.created_at ASC, v.id ASC
	`, pq.Array(productIDs), storeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var v domain.ProductVariant
		var attrsRaw, selectionRaw, imagesRaw []byte
		var maxQty sql.NullInt32
		var spncNumber sql.NullInt32
		var cost sql.NullInt64
		var salePrice sql.NullInt64
		var saleFrom, saleTo sql.NullTime
		var shipClass, taxClass sql.NullString
		var weight, length, width, height sql.NullInt32
		if err := rows.Scan(&v.ID, &v.ProductID, &v.Spnc, &spncNumber, &v.Name, &attrsRaw, &v.IsDefault, &v.Stock, &cost, &selectionRaw, &v.InventoryMode, &v.IsActive, &v.CombinationKey, &v.MinCartQty, &maxQty, &weight, &length, &width, &height, &salePrice, &saleFrom, &saleTo, &shipClass, &taxClass, &imagesRaw); err != nil {
			return nil, err
		}
		if weight.Valid {
			n := int(weight.Int32)
			v.WeightGrams = &n
		}
		if length.Valid {
			n := int(length.Int32)
			v.LengthMM = &n
		}
		if width.Valid {
			n := int(width.Int32)
			v.WidthMM = &n
		}
		if height.Valid {
			n := int(height.Int32)
			v.HeightMM = &n
		}
		if salePrice.Valid {
			s := salePrice.Int64
			v.SalePrice = &s
		}
		if saleFrom.Valid {
			f := saleFrom.Time
			v.SaleFrom = &f
		}
		if saleTo.Valid {
			t := saleTo.Time
			v.SaleTo = &t
		}
		if shipClass.Valid {
			s := shipClass.String
			v.ShippingClass = &s
		}
		if taxClass.Valid {
			s := taxClass.String
			v.TaxClass = &s
		}
		if len(imagesRaw) > 0 {
			var imgs []string
			if err := json.Unmarshal(imagesRaw, &imgs); err == nil && len(imgs) > 0 {
				v.Images = imgs
			}
		}
		if spncNumber.Valid {
			n := int(spncNumber.Int32)
			v.SpncNumber = &n
		}
		if cost.Valid {
			c := cost.Int64
			v.SupplierBaseCost = &c
		}
		v.Selection = map[string]string{}
		if err = json.Unmarshal(selectionRaw, &v.Selection); err != nil {
			return nil, err
		}
		if maxQty.Valid {
			n := int(maxQty.Int32)
			v.MaxCartQty = &n
		}
		v.Attributes = parseProductSpecs(attrsRaw)
		out[v.ProductID] = append(out[v.ProductID], v)
	}
	return out, rows.Err()
}

// GetProductVariantsForStore returns one product's store-filtered
// variants in repo order (P2(a)).
func (r *CatalogRepository) GetProductVariantsForStore(ctx context.Context, productID, storeID string) ([]domain.ProductVariant, error) {
	byProduct, err := r.GetVariantsByProductIDsForStore(ctx, []string{productID}, storeID)
	if err != nil {
		return nil, err
	}
	variants := byProduct[productID]
	if variants == nil {
		variants = []domain.ProductVariant{}
	}
	return variants, nil
}

// GetStoreVariantDefaults returns, for one store, the per-store
// default variant per product (P2(c)): map[productID]variantID.
// Absence = fall back to the product-level default. One batched
// query per list/detail request.
func (r *CatalogRepository) GetStoreVariantDefaults(ctx context.Context, storeID string, productIDs []string) (map[string]string, error) {
	return r.getStoreVariantDefaultsQ(ctx, r.db, storeID, productIDs)
}

func (r *CatalogRepository) getStoreVariantDefaultsQ(ctx context.Context, q catalogQuerier, storeID string, productIDs []string) (map[string]string, error) {
	out := map[string]string{}
	if storeID == "" || storeID == "central" || len(productIDs) == 0 {
		return out, nil
	}
	rows, err := q.QueryContext(ctx, `SELECT product_id, variant_id FROM store_variant_defaults WHERE store_id = $1 AND product_id = ANY($2)`, storeID, pq.Array(productIDs))
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var pid, vid string
		if err := rows.Scan(&pid, &vid); err != nil {
			return nil, err
		}
		out[pid] = vid
	}
	return out, rows.Err()
}

// GetProductBySpn resolves a product by its public spn_number (D46
// decision: implement the server lookup so shared spn- links work).
// It deliberately has NO is_active condition: detail of an inactive
// product returns 200 in live (D42, live-confirmed-200).
func (r *CatalogRepository) GetProductBySpn(ctx context.Context, spn int64) (*domain.Product, error) {
	query := `
		SELECT p.id, p.title, p.slug, COALESCE(p.category_slug, ''), p.supplier_id, p.original_price,
		       p.supplier_base_cost, p.platform_margin, p.is_original, p.stock,
		       COALESCE(p.image_url, ''), COALESCE(p.description, ''), ` + productWarehouseLabelSQL + `,
		       p.preparation_days, COALESCE(p.supplier_warranty, ''), p.is_featured, p.is_special_deal,
		       COALESCE(p.fulfillment_method, 'warehouse'),
		       COALESCE(p.supply_option, '1day'),
		       p.is_active, COALESCE(p.brand, ''), p.spn_number, p.specs,
		       p.length_mm, p.width_mm, p.height_mm, p.weight_grams,
		       COALESCE(to_jsonb(p)->>'product_type','legacy'), COALESCE((to_jsonb(p)->>'schema_version')::int,0), to_jsonb(p)->'attribute_schema',
		       COALESCE(ARRAY_AGG(pn.niche_id) FILTER (WHERE pn.niche_id IS NOT NULL), '{}') AS niche_ids,
		       COALESCE(p.shipping_class, 'standard'), COALESCE(p.tax_class, 'standard')
		FROM products p
		LEFT JOIN product_niches pn ON p.id = pn.product_id
		WHERE p.spn_number = $1
		GROUP BY p.id
	`
	row := r.db.QueryRowContext(ctx, query, spn)
	var p domain.Product
	var nicheIDs pq.StringArray
	var specsRaw []byte
	if err := scanProductRow(row, &p, &nicheIDs, &specsRaw); err != nil {
		if err == sql.ErrNoRows {
			return nil, nil
		}
		return nil, fmt.Errorf("failed to query product by spn: %w", err)
	}
	p.NicheIDs = []string(nicheIDs)
	p.Specs = parseProductSpecs(specsRaw)
	return &p, nil
}

// GetProductImages returns a product's gallery in sort_order order
// (specs/gallery shared gap: expose the DB gallery in detail).
func (r *CatalogRepository) GetProductImages(ctx context.Context, productID string) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT image_url FROM product_images
		WHERE product_id = $1
		ORDER BY sort_order ASC, created_at ASC, id ASC
	`, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	images := []string{}
	for rows.Next() {
		var url string
		if err := rows.Scan(&url); err != nil {
			return nil, err
		}
		images = append(images, url)
	}
	return images, rows.Err()
}

// GetProductStoreCount counts distinct stores carrying a product in
// store_products (D21 detail storeCount). The live semantics of
// storeCount are unproven beyond the single observed value 0 for
// prod-1793551155965; this definition (distinct store_products rows)
// is the documented reading, not a proven live formula.
func (r *CatalogRepository) GetProductStoreCount(ctx context.Context, productID string) (int, error) {
	var n int
	err := r.db.QueryRowContext(ctx, `
		SELECT COUNT(DISTINCT store_id) FROM store_products WHERE product_id = $1
	`, productID).Scan(&n)
	if err != nil {
		return 0, err
	}
	return n, nil
}

// LogSearchEvent records the listed result count and the public catalog count.
// A nil catalog count means that the listing came from a restricted assortment
// or was filtered; compare the search term against the public catalog itself.
func (r *CatalogRepository) LogSearchEvent(ctx context.Context, termNormalized, storeSlug string, resultCount int, catalogResultCount *int) error {
	if termNormalized == "" {
		return nil
	}
	const log = `INSERT INTO search_queries (term_normalized, store_slug, result_count, catalog_result_count)`
	if catalogResultCount != nil {
		_, err := r.db.ExecContext(ctx, log+` VALUES ($1, $2, $3, $4)`, termNormalized, storeSlug, resultCount, *catalogResultCount)
		return err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	setSearchJITOff(ctx, tx)
	args := []any{termNormalized, storeSlug, resultCount}
	arg := func(value any) string { args = append(args, value); return fmt.Sprintf("$%d", len(args)) }
	predicate, _ := buildSearchCondition(termNormalized, arg, true)
	_, err = tx.ExecContext(ctx, log+` SELECT $1::text, $2::text, $3::integer, COUNT(*)`+publicCatalogSearchBase+predicate, args...)
	if err != nil {
		return err
	}
	return tx.Commit()
}

// AggregateSearchQueriesDaily aggregates search_queries by Asia/Tehran
// calendar day, following the bucketing rule in migration 202610220003.
// It only AGGREGATES: it writes nowhere (see RollupSearchQueries).
func (r *CatalogRepository) AggregateSearchQueriesDaily(ctx context.Context) ([]domain.SearchDailyAggregate, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT term_normalized, store_slug,
		       (created_at AT TIME ZONE 'Asia/Tehran')::date AS day,
		       COUNT(*),
		       COALESCE(SUM(CASE WHEN result_count = 0 THEN 1 ELSE 0 END), 0)
		FROM search_queries
		GROUP BY term_normalized, store_slug, day
		ORDER BY day ASC, term_normalized ASC, store_slug ASC
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []domain.SearchDailyAggregate{}
	for rows.Next() {
		var a domain.SearchDailyAggregate
		if err := rows.Scan(&a.TermNormalized, &a.StoreSlug, &a.Day, &a.Searches, &a.ZeroResultSearches); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

// RollupSearchQueries is the repository entry point named by migration
// 202610220003 and by the live binary symbol RollupSearchQueries.
// TODO U73: the rollup DESTINATION is unverified (live
// search_term_daily holds 0 rows and Team 09 left the hourly worker
// tick a documented no-op), so this function returns the aggregates
// WITHOUT persisting them. Wiring a write destination belongs to the
// supervisor once U73 is resolved; do not assume search_term_daily is
// the hourly destination.
func (r *CatalogRepository) RollupSearchQueries(ctx context.Context) ([]domain.SearchDailyAggregate, error) {
	return r.AggregateSearchQueriesDaily(ctx)
}

// GetBrands returns every distinct Digikala brand in dk_category_brands
// (D40, new API shape: live 404ed here). Brands are reference-only
// suggestion data, not merged into products.brand.
func (r *CatalogRepository) GetBrands(ctx context.Context) ([]domain.CategoryBrand, error) {
	// Seek past all duplicates of the previous ID via dk_category_brands_lookup_idx.
	// A brand can be present in hundreds of categories. Keep the same first
	// title as DISTINCT ON, with a deterministic tie-break for equal titles.
	rows, err := r.db.QueryContext(ctx, `
		WITH RECURSIVE brands AS (
			(SELECT dk_brand_id, code, title_fa, title_en FROM dk_category_brands
			 ORDER BY dk_brand_id, title_fa, category_id LIMIT 1)
			UNION ALL
			SELECT next_brand.* FROM brands prev
			CROSS JOIN LATERAL (
				SELECT dk_brand_id, code, title_fa, title_en FROM dk_category_brands
				WHERE dk_brand_id > prev.dk_brand_id
				ORDER BY dk_brand_id, title_fa, category_id LIMIT 1
			) next_brand
		)
		SELECT dk_brand_id, COALESCE(code, ''), title_fa, COALESCE(title_en, '')
		FROM brands ORDER BY dk_brand_id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	brands := []domain.CategoryBrand{}
	for rows.Next() {
		var b domain.CategoryBrand
		if err := rows.Scan(&b.ID, &b.Code, &b.TitleFa, &b.TitleEn); err != nil {
			return nil, err
		}
		brands = append(brands, b)
	}
	return brands, rows.Err()
}

// GetCategoryBrandsBySlug returns a category's Digikala brands (D40),
// matched by slug or id. An unknown category yields an empty list, not
// an error: the route exists, the category simply has no facet data.
func (r *CatalogRepository) GetCategoryBrandsBySlug(ctx context.Context, slugOrID string) ([]domain.CategoryBrand, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT b.dk_brand_id, COALESCE(b.code, ''), b.title_fa, COALESCE(b.title_en, '')
		FROM dk_category_brands b
		JOIN categories c ON c.id = b.category_id
		WHERE c.slug = $1 OR c.id = $1
		ORDER BY b.title_fa ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	brands := []domain.CategoryBrand{}
	for rows.Next() {
		var b domain.CategoryBrand
		if err := rows.Scan(&b.ID, &b.Code, &b.TitleFa, &b.TitleEn); err != nil {
			return nil, err
		}
		brands = append(brands, b)
	}
	return brands, rows.Err()
}

// GetCategoryAttributesBySlug returns a category's OWN Digikala
// attributes with their per-category values (D40). No inherited or
// descendant union is computed: the migration comment for
// 202610280011 describes such a union as a design idea, not a proven
// live behaviour, so it is not implemented here.
func (r *CatalogRepository) GetCategoryAttributesBySlug(ctx context.Context, slugOrID string) ([]domain.DkAttribute, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT a.dk_attr_id, a.title, a.type
		FROM dk_category_attributes ca
		JOIN dk_attributes a ON a.dk_attr_id = ca.dk_attr_id
		JOIN categories c ON c.id = ca.category_id
		WHERE c.slug = $1 OR c.id = $1
		ORDER BY a.dk_attr_id ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	attrs := []domain.DkAttribute{}
	byID := map[int]int{}
	for rows.Next() {
		var a domain.DkAttribute
		if err := rows.Scan(&a.ID, &a.Title, &a.Type); err != nil {
			rows.Close()
			return nil, err
		}
		a.Values = []domain.DkAttributeValue{}
		byID[a.ID] = len(attrs)
		attrs = append(attrs, a)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()
	if len(attrs) == 0 {
		return attrs, nil
	}
	valueRows, err := r.db.QueryContext(ctx, `
		SELECT cav.dk_attr_id, v.dk_value_id, v.title_fa, COALESCE(v.title_en, '')
		FROM dk_category_attribute_values cav
		JOIN dk_attribute_values v
		  ON v.dk_attr_id = cav.dk_attr_id AND v.dk_value_id = cav.dk_value_id
		JOIN categories c ON c.id = cav.category_id
		WHERE c.slug = $1 OR c.id = $1
		ORDER BY cav.dk_attr_id ASC, v.dk_value_id ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer valueRows.Close()
	for valueRows.Next() {
		var attrID int
		var v domain.DkAttributeValue
		if err := valueRows.Scan(&attrID, &v.ID, &v.TitleFa, &v.TitleEn); err != nil {
			return nil, err
		}
		if idx, ok := byID[attrID]; ok {
			attrs[idx].Values = append(attrs[idx].Values, v)
		}
	}
	return attrs, valueRows.Err()
}

// FIX 51 — live category-attributes editor (ql): colors and brands for a
// category, from the Digikala tables. JSON keys match live's ql shape.
type DkCategoryColor struct {
	ID      int    `json:"id"`
	Title   string `json:"title"`
	HexCode string `json:"hexCode"`
}

func (r *CatalogRepository) GetCategoryColorsBySlug(ctx context.Context, slugOrID string) ([]DkCategoryColor, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT cc.dk_color_id, cc.title, COALESCE(cc.hex_code, '')
		FROM dk_category_colors cc
		JOIN categories c ON c.id = cc.category_id
		WHERE c.slug = $1 OR c.id = $1
		ORDER BY cc.dk_color_id ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DkCategoryColor{}
	for rows.Next() {
		var col DkCategoryColor
		if err := rows.Scan(&col.ID, &col.Title, &col.HexCode); err != nil {
			return nil, err
		}
		out = append(out, col)
	}
	return out, rows.Err()
}

// GetCategoryColorsInherited returns a de-duplicated set of colors from a
// category's descendants. It is intentionally a fallback for categories that
// have no own facets; callers must prefer GetCategoryColorsBySlug whenever it
// returns data so a category's precise palette is not broadened.
func (r *CatalogRepository) GetCategoryColorsInherited(ctx context.Context, slugOrID string) ([]DkCategoryColor, error) {
	rows, err := r.db.QueryContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id FROM categories WHERE slug = $1 OR id = $1
			UNION ALL
			SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
		)
		SELECT DISTINCT ON (cc.dk_color_id)
			cc.dk_color_id, cc.title, COALESCE(cc.hex_code, '')
		FROM dk_category_colors cc
		WHERE cc.category_id IN (SELECT id FROM sub)
		  AND cc.category_id NOT IN (SELECT id FROM categories WHERE slug = $1 OR id = $1)
		ORDER BY cc.dk_color_id, cc.title ASC, COALESCE(cc.hex_code, '') ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []DkCategoryColor{}
	for rows.Next() {
		var color DkCategoryColor
		if err := rows.Scan(&color.ID, &color.Title, &color.HexCode); err != nil {
			return nil, err
		}
		out = append(out, color)
	}
	return out, rows.Err()
}

// GetCategoryAttributesInherited returns the attributes of a category's
// descendant categories (live's ql "inherited" branch: shown when the
// category itself has no attributes of its own).
func (r *CatalogRepository) GetCategoryAttributesInherited(ctx context.Context, slugOrID string) ([]domain.DkAttribute, error) {
	rows, err := r.db.QueryContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id FROM categories WHERE slug = $1 OR id = $1
			UNION ALL
			SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
		)
		SELECT DISTINCT a.dk_attr_id, a.title, a.type
		FROM dk_category_attributes ca
		JOIN dk_attributes a ON a.dk_attr_id = ca.dk_attr_id
		WHERE ca.category_id IN (SELECT id FROM sub)
		  AND ca.category_id NOT IN (SELECT id FROM categories WHERE slug = $1 OR id = $1)
		ORDER BY a.dk_attr_id ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	attrs := []domain.DkAttribute{}
	byID := map[int]int{}
	for rows.Next() {
		var a domain.DkAttribute
		if err := rows.Scan(&a.ID, &a.Title, &a.Type); err != nil {
			return nil, err
		}
		a.Values = []domain.DkAttributeValue{}
		byID[a.ID] = len(attrs)
		attrs = append(attrs, a)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(attrs) == 0 {
		return attrs, nil
	}
	valueRows, err := r.db.QueryContext(ctx, `
		WITH RECURSIVE sub AS (
			SELECT id FROM categories WHERE slug = $1 OR id = $1
			UNION ALL
			SELECT c.id FROM categories c JOIN sub s ON c.parent_id = s.id
		)
		SELECT DISTINCT cav.dk_attr_id, v.dk_value_id, v.title_fa, COALESCE(v.title_en, '')
		FROM dk_category_attribute_values cav
		JOIN dk_attribute_values v
		  ON v.dk_attr_id = cav.dk_attr_id AND v.dk_value_id = cav.dk_value_id
		WHERE cav.category_id IN (SELECT id FROM sub)
		ORDER BY cav.dk_attr_id ASC, v.dk_value_id ASC
	`, slugOrID)
	if err != nil {
		return nil, err
	}
	defer valueRows.Close()
	for valueRows.Next() {
		var attrID int
		var v domain.DkAttributeValue
		if err := valueRows.Scan(&attrID, &v.ID, &v.TitleFa, &v.TitleEn); err != nil {
			return nil, err
		}
		if idx, ok := byID[attrID]; ok {
			attrs[idx].Values = append(attrs[idx].Values, v)
		}
	}
	return attrs, valueRows.Err()
}

// SearchCategories searches categories by slug or title (D40, new API
// shape: live 404ed here). An empty query returns an empty list, never
// the whole 3,184-row tree. The 50-row limit is a new-API practicality,
// not a live-proven value, and is documented as such.
func (r *CatalogRepository) SearchCategories(ctx context.Context, q string) ([]domain.Category, error) {
	out := []domain.Category{}
	if strings.TrimSpace(q) == "" {
		return out, nil
	}
	pattern := "%" + strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(q) + "%"
	rows, err := r.db.QueryContext(ctx, `
		SELECT id, title, slug, icon_name, COALESCE(gradient, ''), COALESCE(image_url, ''), parent_id
		FROM categories
		WHERE slug ILIKE $1 OR title ILIKE $1
		ORDER BY id ASC
		LIMIT 50
	`, pattern)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var c domain.Category
		var parentID sql.NullString
		if err := rows.Scan(&c.ID, &c.Title, &c.Slug, &c.IconName, &c.Gradient, &c.ImageURL, &parentID); err != nil {
			return nil, err
		}
		if parentID.Valid {
			p := parentID.String
			c.ParentID = &p
		}
		out = append(out, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if counts, err := r.GetCategoryProductCounts(ctx); err == nil {
		for i := range out {
			out[i].ProductCount = counts[out[i].ID]
		}
	}
	return out, nil
}

// catalogReviewApprovalNote is the message recorded in MASTER D61 for
// the review dossier ("on approval, product is created without
// origin"). It is served as data for the Team 08 component; this
// endpoint does not enforce any origin rule.
const catalogReviewApprovalNote = "در صورت تأیید، کالا بدون مبدأ ساخته می‌شود"

// GetCatalogReviewDossier serves the D61 backend data: package
// dimensions, product height, warranty, central-warehouse vs
// direct-supplier shipping, and any stored rejection reason. The id
// may be a product id (post-approval dossier) or a pending_approvals
// proposal id (pre-approval dossier). Package dimensions are served
// from the products dimension columns (length/width/height/weight):
// no separate packaging-dimension column exists on products, and none
// is invented here. A nil return with nil error means "not found".
func (r *CatalogRepository) GetCatalogReviewDossier(ctx context.Context, id string) (*domain.CatalogReviewDossier, error) {
	if p, err := r.GetProductByID(ctx, id); err != nil {
		return nil, err
	} else if p != nil {
		images, _ := r.GetProductImages(ctx, p.ID)
		if images == nil {
			images = []string{}
		}
		variants, _ := r.GetProductVariants(ctx, p.ID)
		var rejection *string
		var rr sql.NullString
		if err := r.db.QueryRowContext(ctx, `
			SELECT rejection_reason FROM pending_approvals
			WHERE target_id = $1 AND entity_type = 'proposed_product'
			ORDER BY created_at DESC LIMIT 1
		`, p.ID).Scan(&rr); err == nil && rr.Valid && rr.String != "" {
			s := rr.String
			rejection = &s
		}
		status := "inactive"
		if p.IsActive {
			status = "active"
		}
		specs := p.Specs
		if specs == nil {
			specs = map[string]interface{}{}
		}
		return &domain.CatalogReviewDossier{
			ProductID: p.ID,
			Title:     p.Title,
			Slug:      p.Slug,
			Brand:     p.Brand,
			Category:  p.CategorySlug,
			Status:    status,
			PackageDimensions: domain.DossierDimensions{
				LengthMm:    p.LengthMM,
				WidthMm:     p.WidthMM,
				HeightMm:    p.HeightMM,
				WeightGrams: p.WeightGrams,
			},
			ProductHeightMm: p.HeightMM,
			WeightGrams:     p.WeightGrams,
			Warranty:        p.SupplierWarranty,
			Fulfillment:     p.FulfillmentMethod,
			ShippingMode:    dossierShippingMode(p.FulfillmentMethod),
			Specs:           specs,
			Images:          images,
			VariantCount:    len(variants),
			RejectionReason: rejection,
			ApprovalNote:    catalogReviewApprovalNote,
		}, nil
	}

	var title, requestedBy, status string
	var rawData []byte
	var rr sql.NullString
	err := r.db.QueryRowContext(ctx, `
		SELECT title, requested_data, requested_by, status, rejection_reason
		FROM pending_approvals
		WHERE id = $1 AND entity_type = 'proposed_product'
	`, id).Scan(&title, &rawData, &requestedBy, &status, &rr)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	data := map[string]interface{}{}
	_ = json.Unmarshal(rawData, &data)
	str := func(keys ...string) string {
		for _, k := range keys {
			if v, ok := data[k].(string); ok && v != "" {
				return v
			}
		}
		return ""
	}
	num := func(keys ...string) *int {
		for _, k := range keys {
			if v, ok := data[k].(float64); ok && v > 0 {
				n := int(v)
				return &n
			}
		}
		return nil
	}
	fulfillment := str("fulfillment_method", "fulfillmentMethod")
	if fulfillment == "" {
		fulfillment = "warehouse"
	}
	var rejection *string
	if rr.Valid && rr.String != "" {
		s := rr.String
		rejection = &s
	}
	proposalID := id
	return &domain.CatalogReviewDossier{
		ProductID:  "",
		ProposalID: &proposalID,
		Title:      title,
		Slug:       "",
		Brand:      str("brand"),
		Category:   str("category", "categorySlug"),
		Status:     status,
		PackageDimensions: domain.DossierDimensions{
			LengthMm:    num("length_mm", "lengthMm"),
			WidthMm:     num("width_mm", "widthMm"),
			HeightMm:    num("height_mm", "heightMm"),
			WeightGrams: num("weight_grams", "weightGrams"),
		},
		ProductHeightMm: num("height_mm", "heightMm"),
		WeightGrams:     num("weight_grams", "weightGrams"),
		Warranty:        str("supplier_warranty", "warranty"),
		Fulfillment:     fulfillment,
		ShippingMode:    dossierShippingMode(fulfillment),
		Specs:           map[string]interface{}{},
		Images:          []string{},
		VariantCount:    0,
		RejectionReason: rejection,
		ApprovalNote:    catalogReviewApprovalNote,
	}, nil
}

// dossierShippingMode maps a fulfillment_method value to the dossier's
// central-warehouse vs direct-supplier wording (D61). Unknown values
// pass through unchanged rather than being forced into either bucket.
func dossierShippingMode(fulfillment string) string {
	switch fulfillment {
	case "warehouse":
		return "central-warehouse"
	case "supplier_direct":
		return "direct-supplier"
	default:
		return fulfillment
	}
}

// PublicProductReview contains only data shown to buyers and suppliers.
type PublicProductReview struct {
	ID          string
	DisplayName string
	Rating      int
	Body        string
	CreatedAt   time.Time
}

// GetPublishedReviewPage keeps the page and aggregate rating in the same
// snapshot. Resolve names after limiting the page, using the users primary key.
func (r *CatalogRepository) GetPublishedReviewPage(ctx context.Context, productID string, limit, offset int) ([]PublicProductReview, int, float64, error) {
	return r.GetPublishedReviewPageForStore(ctx, productID, "", limit, offset)
}

// An explicit store scope never inherits another seller's or a historic
// unattributed review. The supplier modal still uses the global product feed.
func (r *CatalogRepository) GetPublishedReviewPageForStore(ctx context.Context, productID, storeID string, limit, offset int) ([]PublicProductReview, int, float64, error) {
	rows, err := r.db.QueryContext(ctx, `
		WITH visible AS (
			SELECT id, user_id, rating, comment, created_at
			FROM published_product_reviews
			WHERE product_id=$1 AND ($4='' OR store_id=$4)
		), stats AS (
			SELECT COUNT(*) AS total, COALESCE(AVG(rating), 0)::double precision AS average
			FROM visible
		),
		page AS (
			SELECT id, user_id, rating, comment, created_at
			FROM visible
			ORDER BY created_at DESC, id DESC
			LIMIT $2 OFFSET $3
		)
		SELECT stats.total, stats.average, p.id, NULLIF(BTRIM(u.full_name), ''), p.rating, p.comment, p.created_at
		FROM stats
		LEFT JOIN page p ON TRUE
		LEFT JOIN users u ON u.id = CASE
			WHEN p.user_id ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN p.user_id::uuid
		END
		ORDER BY p.created_at DESC, p.id DESC
	`, productID, limit, offset, storeID)
	if err != nil {
		return nil, 0, 0, err
	}
	defer rows.Close()

	items := []PublicProductReview{}
	var total int
	var average float64
	for rows.Next() {
		var id, name, body sql.NullString
		var rating sql.NullInt64
		var createdAt sql.NullTime
		if err := rows.Scan(&total, &average, &id, &name, &rating, &body, &createdAt); err != nil {
			return nil, 0, 0, err
		}
		// A left join retains the aggregate when the requested page is empty.
		if id.Valid {
			items = append(items, PublicProductReview{
				ID: id.String, DisplayName: name.String, Rating: int(rating.Int64), Body: body.String, CreatedAt: createdAt.Time,
			})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, 0, 0, err
	}
	return items, total, average, nil
}

// LoadCatalogPageRowsTx hydrates public catalog data in the same snapshot as
// price refresh and page selection. Keep stock and visibility reads atomic.
func (r *CatalogRepository) LoadCatalogPageRowsTx(ctx context.Context, tx *sql.Tx, ids []string, storeID string) ([]domain.Product, map[string][]domain.ProductVariant, map[string]string, error) {
	products, err := r.getProductsByIDsQ(ctx, tx, ids)
	if err != nil {
		return nil, nil, nil, err
	}
	variants, err := r.getVariantsByProductIDsForStoreQ(ctx, tx, ids, storeID)
	if err != nil {
		return nil, nil, nil, err
	}
	defaults, err := r.getStoreVariantDefaultsQ(ctx, tx, storeID, ids)
	if err != nil {
		return nil, nil, nil, err
	}
	return products, variants, defaults, nil
}

// JoyMarketOriginals reads each option's pre-markdown price in whole toman.
func (r *CatalogRepository) JoyMarketOriginals(ctx context.Context, productID string) (map[string]int64, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT v.id, (s.source_payload #>> '{prices,regular_price}')::bigint
 FROM product_variants v JOIN product_variant_external_sources s ON s.variant_id=v.id
 WHERE v.product_id=$1 AND s.source='joymarket' AND s.source_payload #>> '{prices,currency_code}'='IRT'
 AND s.source_payload #>> '{prices,currency_minor_unit}'='0'`, productID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var id string
		var amount int64
		if err := rows.Scan(&id, &amount); err != nil {
			return nil, err
		}
		out[id] = amount
	}
	return out, rows.Err()
}
