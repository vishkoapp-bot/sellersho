package repository

import (
	"context"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/pricing"
	"github.com/lib/pq"
)

// PartnerProduct is the complete public projection. In particular, no
// authenticated seller cost, supplier details or stock counts leave the repo.
type PartnerProduct struct {
	ID            string   `json:"id"`
	Title         string   `json:"title"`
	ImageURL      string   `json:"imageUrl"`
	CategorySlug  string   `json:"categorySlug"`
	CategoryTitle string   `json:"categoryTitle"`
	InStock       bool     `json:"inStock"`
	NicheIDs      []string `json:"nicheIds"`
	NicheTitles   []string `json:"nicheTitles"`
}

// ListPartnerProducts uses the same SKU visibility and minimum-quantity
// predicate as the seller picker, scoped to the active central catalog.
// The picker checks the actual store's ownership and assortment again after
// signup. Never let a requested store slug, a grant, or a session widen this
// selection. Omit the original development fixtures and generated demo IDs.
func (r *CatalogRepository) ListPartnerProducts(ctx context.Context) ([]PartnerProduct, error) {
	// Bound the category interleaving and the pricing work to a small sample
	// in the existing public featured order (products_public_featured_idx).
	const query = `WITH sample AS (
		  SELECT p.id,p.title,p.image_url,p.category_slug,c.title AS category_title,
		         COALESCE((SELECT array_agg(pn.niche_id ORDER BY pn.niche_id) FROM product_niches pn WHERE pn.product_id=p.id), '{}') AS niche_ids,
		         COALESCE((SELECT array_agg(n.title ORDER BY n.id) FROM product_niches pn JOIN niches n ON n.id=pn.niche_id WHERE pn.product_id=p.id), '{}') AS niche_titles,
		       COALESCE(p.is_featured,false) AS featured,p.created_at,
		       p.supplier_base_cost,p.original_price,
		       COALESCE(pp.pct,cp.pct,ps.platform_pct) AS platform_pct,
		       ps.central_profit_pct,COALESCE(mc.max_margin_pct,ps.max_profit_margin) AS ceiling
		  FROM products p
		  JOIN stores scope_store ON scope_store.slug='central'
		    AND scope_store.owner_type='central' AND scope_store.status='active'
		  JOIN suppliers s ON s.id=p.supplier_id AND s.approval_status='approved'
		  JOIN categories c ON c.slug=p.category_slug AND c.is_active
		  JOIN platform_settings ps ON ps.id=1
		  LEFT JOIN platform_pct_products pp ON pp.product_id=p.id
		  LEFT JOIN platform_pct_categories cp ON cp.category_slug=p.category_slug
		  LEFT JOIN product_margin_ceilings mc ON mc.product_id=p.id
		 WHERE p.id<>'' AND p.supplier_base_cost>0 AND p.id NOT LIKE 'demo-%'
		   AND p.id NOT IN ('prod-1','prod-2','prod-3','prod-4','prod-5','prod-6')
		   AND p.image_url LIKE '/static/uploads/products/%.webp'
		   AND ` + sellerCandidateInStock + `
		 ORDER BY COALESCE(p.is_featured,false) DESC,p.created_at DESC,p.id
		 LIMIT 72
	)
	SELECT id,title,image_url,category_slug,category_title,niche_ids,niche_titles,
	       GREATEST(supplier_base_cost,sku.highest),original_price,
	       platform_pct,central_profit_pct,ceiling
	FROM sample
	CROSS JOIN LATERAL (
		SELECT MIN(v.supplier_base_cost) AS lowest, MAX(v.supplier_base_cost) AS highest
		FROM product_variants v WHERE v.product_id=sample.id AND v.is_active
	) sku
	WHERE COALESCE(sku.lowest,supplier_base_cost)>0
	ORDER BY row_number() OVER (PARTITION BY category_slug ORDER BY featured DESC,created_at DESC,id),
	         featured DESC,created_at DESC,id`
	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	products := make([]PartnerProduct, 0)
	for rows.Next() {
		var item PartnerProduct
		var product domain.Product
		var settings pricing.PlatformPricingSettings
		if err := rows.Scan(&item.ID, &item.Title, &item.ImageURL, &item.CategorySlug, &item.CategoryTitle, pq.Array(&item.NicheIDs), pq.Array(&item.NicheTitles),
			&product.SupplierBaseCost, &product.OriginalPrice, &settings.PlatformPct, &settings.CentralProfitPct,
			&settings.MaxProfitMargin); err != nil {
			return nil, err
		}
		// Both rates are nonnegative and common to all choices in a new
		// store. Checking the largest parent/SKU cost therefore bounds both
		// price paths. Null SKU costs inherit the parent as in ResolveVariantsAt.
		product.ID, product.CategorySlug = item.ID, item.CategorySlug
		if pricing.ResolveReferencePricing(product, domain.Store{OwnerType: "central"}, &settings, nil).PricingError != "" ||
			pricing.ResolveReferencePricing(product, domain.Store{OwnerType: "dropshipper"}, &settings, nil).PricingError != "" {
			continue
		}
		item.InStock = true
		products = append(products, item)
	}
	return products, rows.Err()
}
