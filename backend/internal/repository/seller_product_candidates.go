package repository

import (
	"context"
	"database/sql"
	"fmt"
	"strings"

	"github.com/drup/platform/internal/catalogpricing"
	"github.com/drup/platform/internal/pricing"
	"github.com/lib/pq"
)

type SellerProductCandidate struct {
	ID       string                  `json:"id"`
	Title    string                  `json:"title"`
	ImageURL string                  `json:"imageUrl"`
	IsActive bool                    `json:"isActive"`
	InStock  *bool                   `json:"inStock,omitempty"`
	Pricing  *SellerCandidatePricing `json:"pricing,omitempty"`
}

// SellerCandidateVariantPrice contains only the store's resolved display prices.
type SellerCandidateVariantPrice struct {
	VariantID     string `json:"variantId"`
	ReferenceCost int64  `json:"referenceCost"`
	FinalPrice    int64  `json:"finalPrice"`
}

type SellerCandidatePricing struct {
	VariantPrices   []SellerCandidateVariantPrice `json:"variantPrices,omitempty"`
	ReferenceCost   int64                         `json:"referenceCost"`
	SuggestedPrice  int64                         `json:"suggestedPrice"`
	EstimatedMargin int64                         `json:"estimatedMargin"`
	// Authoritative variable detection + the real effective margin range
	// across buyable variants, so a newcomer sees their profit on the
	// card before the product ever enters the showcase (DRP-33: a
	// variable product never gets a single product-level margin).
	IsVariable       bool    `json:"isVariable"`
	VariantCount     int     `json:"variantCount"`
	MarginPercentMin float64 `json:"marginPercentMin"`
	MarginPercentMax float64 `json:"marginPercentMax"`
	ProfitMin        int64   `json:"profitMin"`
	ProfitMax        int64   `json:"profitMax"`
	// MarginIsAutomatic: every priced variant resolves through the
	// automatic margin, so the UI labels it «حداکثر مجاز».
	MarginIsAutomatic bool `json:"marginIsAutomatic"`
}

type SellerProductCandidateFilter struct {
	Search, After string
	IDs, Topics   []string
	Limit         int
	// nil keeps the original response and the ID validation path lightweight.
	// false includes availability for every item, true also filters before LIMIT.
	InStockOnly                      *bool
	AvailableFirst, AfterUnavailable bool
}

const sellerCandidateInStock = `p.is_active AND ` + catalogSellableStockPredicate

// ListSellerProductCandidates reads a page of eligible products outside the
// showcase of a store already checked by OwnedStore. One extra row indicates
// whether there is a next page.
func (r *StoreRepository) ListSellerProductCandidates(ctx context.Context, storeID string, filter SellerProductCandidateFilter) ([]SellerProductCandidate, bool, error) {
	limit, ids := filter.Limit, filter.IDs
	if limit < 1 || limit > 100 || len(ids) > 100 || len(filter.Topics) > 100 {
		return nil, false, ErrStoreInput
	}
	args := []any{storeID, limit + 1}
	arg := func(value any) string {
		args = append(args, value)
		return fmt.Sprintf("$%d", len(args))
	}
	stockColumn, scopeJoin, stockCondition := "NULL::boolean", "", ""
	if filter.InStockOnly != nil {
		scopeJoin = " JOIN stores scope_store ON scope_store.id=$1"
		stockColumn = "COALESCE((" + sellerCandidateInStock + "), false)"
		if *filter.InStockOnly {
			stockColumn = "TRUE"
			stockCondition = " AND " + sellerCandidateInStock
		}
	}
	query := `SELECT p.id, p.title, COALESCE(p.image_url, ''), p.is_active, ` + stockColumn + ` AS available
		FROM products p` + scopeJoin + `
		WHERE p.id <> '' AND p.supplier_base_cost > 0 AND ` + notSuspendedSupplierClause + `
		AND NOT EXISTS (SELECT 1 FROM store_products sp WHERE sp.store_id = $1 AND sp.product_id = p.id)` + stockCondition
	ranked := filter.AvailableFirst && filter.InStockOnly != nil && !*filter.InStockOnly
	if after := filter.After; after != "" && !ranked {
		query += ` AND p.id > ` + arg(after)
	}
	if search := filter.Search; search != "" {
		escape := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
		query += ` AND p.title ILIKE ` + arg("%"+escape.Replace(search)+"%") + ` ESCAPE '\'`
	}
	if len(ids) > 0 {
		query += ` AND p.id = ANY(` + arg(pq.Array(ids)) + `::varchar[])`
	}
	if len(filter.Topics) > 0 {
		// Match the same active subtrees as the seller's topic picker. Only
		// verified roots expand curated niches, never a broad parent category.
		selected := arg(pq.Array(filter.Topics)) + "::text[]"
		query = activeTopicTree + `, selected_categories AS (
			SELECT id FROM topic_tree
			WHERE '` + categoryTopicPrefix + `' || id = ANY(` + selected + `)
			   OR id IN (SELECT category_id FROM ` + nicheTopicRoots + ` roots(niche_id,category_id)
			             JOIN niches n ON n.id=roots.niche_id WHERE n.id=ANY(` + selected + `))
			UNION
			SELECT c.id FROM topic_tree c JOIN selected_categories s ON c.parent_id=s.id
		) ` + query + ` AND (p.category_slug IN (
			SELECT slug FROM categories JOIN selected_categories USING(id)
		) OR p.id IN (SELECT product_id FROM product_niches pn WHERE NOT EXISTS (SELECT 1 FROM niche_category_roots r WHERE r.niche_id=pn.niche_id) AND niche_id=ANY(` + selected + `)))`
	}
	if ranked {
		// Keep the stock bucket in the cursor so an unavailable item with an
		// earlier id is still visited after the last sellable item.
		query = "SELECT * FROM (" + query + ") AS candidates"
		if filter.After != "" {
			query += " WHERE (NOT available, id) > (" + arg(filter.AfterUnavailable) + "::boolean, " + arg(filter.After) + ")"
		}
		query += " ORDER BY available DESC, id"
	} else {
		query += " ORDER BY p.id"
	}
	rows, err := r.db.QueryContext(ctx, query+` LIMIT $2`, args...)
	if err != nil {
		return nil, false, err
	}
	defer rows.Close()
	products := make([]SellerProductCandidate, 0, limit+1)
	for rows.Next() {
		var product SellerProductCandidate
		if err := rows.Scan(&product.ID, &product.Title, &product.ImageURL, &product.IsActive, &product.InStock); err != nil {
			return nil, false, err
		}
		products = append(products, product)
	}
	if err := rows.Err(); err != nil {
		return nil, false, err
	}
	if len(products) > limit {
		return products[:limit], true, nil
	}
	return products, false, nil
}

// PriceSellerProductCandidates prices only the requested page, using the same
// store-scoped reference pricing as the seller's pricing editor.
func (r *StoreRepository) PriceSellerProductCandidates(ctx context.Context, storeID string, candidates []SellerProductCandidate) error {
	ids := make([]string, 0, len(candidates))
	for _, candidate := range candidates {
		if candidate.InStock != nil && *candidate.InStock {
			ids = append(ids, candidate.ID)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	catalog := NewCatalogRepository(r.db)
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	inputs, err := catalog.LoadCatalogScopeInputsTx(ctx, tx, storeID)
	if err != nil {
		return err
	}
	products, err := catalog.catalogProductsByIDsTx(ctx, tx, ids)
	if err != nil {
		return err
	}
	variants, err := catalog.catalogVariantsByIDsTx(ctx, tx, storeID, true, ids)
	if err != nil {
		return err
	}
	values := make(map[string]*SellerCandidatePricing, len(products))
	for _, p := range products {
		models := variants[p.ID]
		if len(models) == 0 && p.IsActive && p.Stock > 0 && p.SchemaVersion < 2 && p.ProductType != "variable" {
			values[p.ID] = aggregateCandidatePricing(nil, pricing.ResolveReferencePricing(p, inputs.Store, inputs.Settings, inputs.Locks), false)
		}
		buyable := 0
		for _, v := range models {
			if catalogpricing.IsParentPlaceholder(p, v, len(models)) || !catalogpricing.WorkspaceVariantPurchasable(p, v) {
				continue
			}
			buyable++
			cost := p.SupplierBaseCost
			if v.SupplierBaseCost != nil {
				cost = *v.SupplierBaseCost
			}
			var override *pricing.StoreVariantOverride
			if saved, ok := inputs.Overrides[p.ID+"/"+v.ID]; ok {
				override = &saved
			}
			result := pricing.ResolveReferencePricingForStoreProductVariantWithCost(p, cost, v.ID, inputs.Store, inputs.Settings, inputs.Locks, override)
			values[p.ID] = addCandidateVariant(values[p.ID], v.ID, result)
		}
		if priced := values[p.ID]; priced != nil && priced.IsVariable {
			priced.VariantCount = buyable
		}
	}
	for i := range candidates {
		candidates[i].Pricing = values[candidates[i].ID]
	}
	return tx.Commit()
}

func addCandidateVariant(current *SellerCandidatePricing, id string, result pricing.ReferenceResolution) *SellerCandidatePricing {
	if result.PricingError != "" || result.FinalPrice <= 0 {
		return current
	}
	priced := aggregateCandidatePricing(current, result, true)
	priced.VariantPrices = append(priced.VariantPrices, SellerCandidateVariantPrice{
		VariantID: id, ReferenceCost: result.ReferenceCost, FinalPrice: result.FinalPrice,
	})
	return priced
}

// aggregateCandidatePricing folds one priced variant (or the simple
// product itself) into the candidate card pricing: cheapest final price
// drives the headline, margin percent/profit keep the real min-max
// range, and MarginIsAutomatic survives only while every priced
// variant resolves through the automatic margin.
func aggregateCandidatePricing(current *SellerCandidatePricing, result pricing.ReferenceResolution, variable bool) *SellerCandidatePricing {
	if result.PricingError != "" || result.FinalPrice <= 0 {
		return current
	}
	if current == nil {
		return &SellerCandidatePricing{
			ReferenceCost: result.ReferenceCost, SuggestedPrice: result.FinalPrice,
			EstimatedMargin:  result.SellerMargin,
			IsVariable:       variable,
			MarginPercentMin: result.MarginPercent, MarginPercentMax: result.MarginPercent,
			ProfitMin: result.SellerMargin, ProfitMax: result.SellerMargin,
			MarginIsAutomatic: result.ActiveTier == "default",
		}
	}
	if result.FinalPrice < current.SuggestedPrice {
		current.ReferenceCost, current.SuggestedPrice, current.EstimatedMargin =
			result.ReferenceCost, result.FinalPrice, result.SellerMargin
	}
	if result.MarginPercent < current.MarginPercentMin {
		current.MarginPercentMin = result.MarginPercent
	}
	if result.MarginPercent > current.MarginPercentMax {
		current.MarginPercentMax = result.MarginPercent
	}
	if result.SellerMargin < current.ProfitMin {
		current.ProfitMin = result.SellerMargin
	}
	if result.SellerMargin > current.ProfitMax {
		current.ProfitMax = result.SellerMargin
	}
	current.MarginIsAutomatic = current.MarginIsAutomatic && result.ActiveTier == "default"
	return current
}
