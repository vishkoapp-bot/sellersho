package repository

import (
	"context"
	"strings"
)

// The approved central warehouse is pinned by ID, never by its display name.
const joyMarketWarehouse = "wh-tapin-test-20261028"

// Partial catalog projections in older read models omit optional columns.
const demandProductSQL = `(p.id LIKE 'jm-%' AND (to_jsonb(p)->>'spn_number')::bigint BETWEEN 10031634 AND 10031990
 AND to_jsonb(p)->>'slug'='joymarket-'||substring(p.id from 4)
 AND COALESCE(to_jsonb(p)->>'supplier_id','') IN ('','sup-joymarket')
 AND to_jsonb(p)->>'fulfillment_method'='warehouse' AND p.is_active AND p.supplier_base_cost>0)`
const demandVariantSQL = `(` + demandProductSQL + ` AND to_jsonb(v)->>'inventory_mode'='tracked'
 AND (to_jsonb(v)->>'is_active')::boolean AND (to_jsonb(v)->>'supplier_base_cost')::bigint>0)`
const catalogAvailableSQL = `(p.stock>0 OR (p.id LIKE 'jm-%' AND EXISTS (SELECT 1 FROM product_variants v WHERE v.product_id=p.id AND ` + demandVariantSQL + `)))`

// Quote, checkout, payment and capture all require authoritative provenance,
// the exact active SKU and an active central dispatch origin.
func OnDemandOrigin(ctx context.Context, db inventoryOriginReader, productID, variantID string) (FulfillmentOrigin, error) {
	var o FulfillmentOrigin
	if !strings.HasPrefix(productID, "jm-") || variantID == "" {
		return o, nil
	}
	rows, err := db.QueryContext(ctx, `SELECT w.id,w.name FROM products p
 JOIN product_variants v ON v.product_id=p.id
 JOIN product_external_sources pe ON pe.product_id=p.id AND pe.source='joymarket'
 JOIN product_variant_external_sources ve ON ve.variant_id=v.id AND ve.source=pe.source
 JOIN warehouses w ON w.id=$3 AND w.is_active
 WHERE p.id=$1 AND v.id=$2 AND `+demandVariantSQL+`
 AND (p.supplier_id IS NULL OR EXISTS (SELECT 1 FROM suppliers s WHERE s.id=p.supplier_id AND s.approval_status='approved'))`, productID, variantID, joyMarketWarehouse)
	if err != nil {
		return o, err
	}
	defer rows.Close()
	if rows.Next() {
		if err = rows.Scan(&o.WarehouseID, &o.Label); err != nil {
			return o, err
		}
		o.OnDemand = true
	}
	return o, rows.Err()
}
