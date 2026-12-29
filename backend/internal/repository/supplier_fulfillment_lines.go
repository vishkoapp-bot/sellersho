package repository

import (
	"context"

	"github.com/lib/pq"
)

// SupplierFulfillmentLine exposes only the caller's shipping lines. Names and
// SPNC and sale price use the purchased snapshots.
type SupplierFulfillmentLine struct {
	OrderItemID   string `json:"orderItemId"`
	ProductID     string `json:"productId"`
	ProductTitle  string `json:"productTitle"`
	VariantID     string `json:"variantId,omitempty"`
	VariantName   string `json:"variantName,omitempty"`
	VariantSPNC   string `json:"variantSpnc,omitempty"`
	Quantity      int    `json:"quantity"`
	ImageURL      string `json:"imageUrl,omitempty"`
	WholesaleCost int64  `json:"wholesaleCost"`
	LineTotal     int64  `json:"lineTotal"`
	SaleUnitPrice *int64 `json:"saleUnitPrice,omitempty"`
}

// Load one page in a single query, keyed by parcel even when a SKU spans pickups.
func (r *SupplierShipmentRepository) ListSupplierFulfillmentLinesForShipments(ctx context.Context, supplierID string, shipmentIDs []string) (map[string][]SupplierFulfillmentLine, error) {
	out := map[string][]SupplierFulfillmentLine{}
	if len(shipmentIDs) == 0 {
		return out, nil
	}
	rows, err := r.db.QueryContext(ctx, `SELECT s.id, oi.id::text,oi.product_id,COALESCE(NULLIF(to_jsonb(oi)->>'product_title_snapshot',''),p.title),COALESCE(oi.variant_id::text,''),COALESCE(oi.variant_name,''),COALESCE(oi.variant_spnc,''),COALESCE((SELECT SUM(x.quantity) FROM order_item_origins x WHERE x.order_item_id=oi.id AND x.origin_type='supplier' AND x.supplier_id=$2 AND (s.supplier_warehouse_id IS NULL OR x.supplier_warehouse_id=s.supplier_warehouse_id)),oi.quantity), COALESCE(p.image_url,''),oi.wholesale_cost,oi.final_unit_price
	 FROM supplier_shipments s JOIN order_items oi ON oi.order_id=s.order_id JOIN products p ON p.id=oi.product_id
	 WHERE s.id = ANY($1::text[]) AND s.supplier_id=$2 AND p.supplier_id=$2
	 AND (EXISTS(SELECT 1 FROM order_item_origins x WHERE x.order_item_id=oi.id AND x.origin_type='supplier' AND x.supplier_id=$2 AND (s.supplier_warehouse_id IS NULL OR x.supplier_warehouse_id=s.supplier_warehouse_id)) OR (s.supplier_warehouse_id IS NULL AND NOT EXISTS(SELECT 1 FROM order_item_origins x WHERE x.order_item_id=oi.id) AND p.fulfillment_method='supplier_direct'))
	 ORDER BY s.id, oi.id`, pq.Array(shipmentIDs), supplierID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var shipmentID string
		var l SupplierFulfillmentLine
		if err := rows.Scan(&shipmentID, &l.OrderItemID, &l.ProductID, &l.ProductTitle, &l.VariantID, &l.VariantName, &l.VariantSPNC, &l.Quantity, &l.ImageURL, &l.WholesaleCost, &l.SaleUnitPrice); err != nil {
			return nil, err
		}
		l.LineTotal = l.WholesaleCost * int64(l.Quantity)
		out[shipmentID] = append(out[shipmentID], l)
	}
	return out, rows.Err()
}

func (r *SupplierShipmentRepository) ListSupplierFulfillmentLines(ctx context.Context, supplierID, orderID string) ([]SupplierFulfillmentLine, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT oi.id::text,oi.product_id,p.title,COALESCE(oi.variant_id::text,''),COALESCE(oi.variant_name,''),COALESCE(oi.variant_spnc,''),COALESCE((SELECT SUM(x.quantity) FROM order_item_origins x WHERE x.order_item_id=oi.id AND x.origin_type='supplier' AND x.supplier_id=$2),oi.quantity)
	 FROM order_items oi JOIN products p ON p.id=oi.product_id
	 WHERE oi.order_id=$1 AND p.supplier_id=$2
	 AND (EXISTS(SELECT 1 FROM order_item_origins x WHERE x.order_item_id=oi.id AND x.origin_type='supplier' AND x.supplier_id=$2) OR (NOT EXISTS(SELECT 1 FROM order_item_origins x WHERE x.order_item_id=oi.id) AND p.fulfillment_method='supplier_direct'))
	 ORDER BY oi.id`, orderID, supplierID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SupplierFulfillmentLine{}
	for rows.Next() {
		var l SupplierFulfillmentLine
		if err := rows.Scan(&l.OrderItemID, &l.ProductID, &l.ProductTitle, &l.VariantID, &l.VariantName, &l.VariantSPNC, &l.Quantity); err != nil {
			return nil, err
		}
		out = append(out, l)
	}
	return out, rows.Err()
}
