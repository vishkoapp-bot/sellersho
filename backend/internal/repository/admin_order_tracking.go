package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/lib/pq"
)

type AdminTrackedOrder struct {
	ShippingParcels json.RawMessage `json:"shippingParcels,omitempty"`
	ID                string                     `json:"id"`
	OrderNumber       string                     `json:"orderNumber"`
	StoreName         string                     `json:"storeName"`
	Province          string                     `json:"province"`
	City              string                     `json:"city"`
	Status            string                     `json:"status"`
	FulfillmentMethod string                     `json:"fulfillmentMethod"`
	TrackingCode      string                     `json:"trackingCode"`
	TrackingNumber    string                     `json:"trackingNumber,omitempty"`
	Carrier           string                     `json:"carrier,omitempty"`
	CreatedAt         time.Time                  `json:"createdAt"`
	PackedAt          *time.Time                 `json:"packedAt,omitempty"`
	ShippedAt         *time.Time                 `json:"shippedAt,omitempty"`
	ConfirmedAt       *time.Time                 `json:"confirmedAt,omitempty"`
	SupplierShipments []AdminTrackedSupplierLeg  `json:"supplierShipments"`
	PaymentStatus     string                     `json:"paymentStatus,omitempty"`
	SupplierItems     []AdminTrackedSupplierItem `json:"supplierItems,omitempty"`
}

type AdminTrackedSupplierItem struct {
	ID        string `json:"id"`
	Title     string `json:"title"`
	Variant   string `json:"variant,omitempty"`
	SPNC      string `json:"spnc,omitempty"`
	Quantity  int    `json:"quantity"`
	UnitPrice int64  `json:"unitPrice"`
}

type AdminSupplierOrderScope struct {
	ID, Subset, ShipmentStatus string
}

// Prefer the recorded supplier at purchase. The catalog is only needed for
// historical items that have no recorded supplier.
func supplierOrderItemsScope(orderID, supplierID string) string {
	return fmt.Sprintf(`FROM order_items oi LEFT JOIN products p ON p.id=oi.product_id
		LEFT JOIN LATERAL (
			SELECT COUNT(NULLIF(x.supplier_id,'')) AS known,
			       SUM(x.quantity) FILTER (WHERE x.supplier_id=%[2]s) AS quantity
			FROM order_item_origins x WHERE x.order_item_id=oi.id AND x.order_id=oi.order_id
		) origin ON TRUE
		WHERE oi.order_id=%[1]s AND (origin.quantity > 0 OR (origin.known=0 AND p.supplier_id=%[2]s))`, orderID, supplierID)
}

type AdminTrackedSupplierLeg struct {
	ID             string     `json:"id"`
	Carrier        string     `json:"carrier"`
	TrackingNumber string     `json:"trackingNumber"`
	Status         string     `json:"status"`
	ShippedAt      *time.Time `json:"shippedAt,omitempty"`
	DeliveredAt    *time.Time `json:"deliveredAt,omitempty"`
	TapinReview    bool       `json:"tapinReview,omitempty"`
	TapinReference string     `json:"tapinReference,omitempty"`
	SupplierName   string     `json:"supplierName,omitempty"`
}

const adminTapinReviewSQL = `s.tapin_register_attempted_at IS NOT NULL AND s.tapin_registered_at IS NULL`

var adminOrderTrackingStatus = map[string]string{
	"":                  "TRUE",
	"pending":           "o.status = 'pending'",
	"preparing":         "o.status IN ('processing', 'picking', 'picked', 'packed')",
	"shipped":           "o.status = 'shipped'",
	"delivered":         "o.status IN ('delivered', 'delivered_unconfirmed', 'delivered_confirmed')",
	"delivery_disputed": "o.status = 'delivery_disputed'",
	"cancelled":         "o.status = 'cancelled'",
	"tapin_review":      "TRUE",
}

var ErrInvalidAdminOrderStatus = errors.New("invalid order status filter")

// ListAdminOrderTracking returns order and shipment data for the tracking list.
// Customer contact data, address details, and internal payment fields are excluded from the projection.
func (r *OrderRepository) ListAdminOrderTracking(ctx context.Context, opts ListPageOptions, status string, references []string) (ListPage[AdminTrackedOrder], error) {
	return r.ListAdminSupplierOrderTracking(ctx, opts, status, references, AdminSupplierOrderScope{})
}

func (r *OrderRepository) ListAdminSupplierOrderTracking(ctx context.Context, opts ListPageOptions, status string, references []string, supplier AdminSupplierOrderScope) (ListPage[AdminTrackedOrder], error) {
	page := ListPage[AdminTrackedOrder]{Items: []AdminTrackedOrder{}, Limit: NormalizeListLimit(opts.Limit)}
	statusFilter, ok := adminOrderTrackingStatus[status]
	if !ok {
		return page, ErrInvalidAdminOrderStatus
	}
	args := []any{page.Limit + 1}
	conditions := []string{statusFilter}
	shipmentScope := ""
	itemProjection := "''::text, '[]'::jsonb"
	if supplier.ID != "" {
		args = append(args, supplier.ID)
		shipmentScope = " AND s.supplier_id = $2"
		items := "EXISTS (SELECT 1 " + supplierOrderItemsScope("o.id", "$2") + ")"
		shipments := "EXISTS (SELECT 1 FROM supplier_shipments s WHERE s.order_id=o.id" + shipmentScope
		switch supplier.Subset {
		case "paid":
			conditions = append(conditions, "o.payment_status = 'paid'", items)
		case "direct":
			if supplier.ShipmentStatus != "" {
				args = append(args, supplier.ShipmentStatus)
				shipments += " AND s.status = $3"
			}
			conditions = append(conditions, shipments+")")
		default:
			conditions = append(conditions, "("+items+" OR "+shipments+"))")
		}
		itemProjection = `COALESCE(recent.payment_status,''), COALESCE((SELECT jsonb_agg(jsonb_build_object(
			'id', oi.id, 'title', COALESCE(p.title,oi.product_id,''), 'variant', COALESCE(oi.variant_name,''), 'spnc', COALESCE(oi.variant_spnc,''),
			'quantity', COALESCE(origin.quantity,oi.quantity), 'unitPrice', oi.final_unit_price) ORDER BY oi.id)
			` + supplierOrderItemsScope("recent.id", "$2") + `), '[]'::jsonb)`
	}
	if status == "tapin_review" {
		conditions = append(conditions, `EXISTS (SELECT 1 FROM supplier_shipments s WHERE s.order_id=o.id AND `+adminTapinReviewSQL+shipmentScope+`)`)
	}
	if len(references) > 0 {
		args = append(args, pq.Array(references))
		arg := fmt.Sprintf("$%d::varchar[]", len(args))
		conditions = append(conditions, fmt.Sprintf(`o.id IN (
			SELECT id FROM orders WHERE id = ANY(%[1]s) OR order_number = ANY(%[1]s)
				OR tracking_code = ANY(%[1]s) OR tracking_number = ANY(%[1]s)
			UNION SELECT order_id FROM supplier_shipments s WHERE tracking_number = ANY(%[1]s)%[2]s
		)`, arg, shipmentScope))
	}
	if opts.Cursor != "" {
		at, id, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return page, err
		}
		conditions = append(conditions, fmt.Sprintf("(o.created_at, o.id) < ($%d, $%d)", len(args)+1, len(args)+2))
		args = append(args, at, id)
	}
	query := `SELECT recent.id, recent.order_number, recent.store_name, recent.customer_province, recent.customer_city,
			recent.status, COALESCE(recent.fulfillment_method, 'warehouse'), recent.tracking_code, COALESCE(recent.tracking_number, ''),
			COALESCE(recent.carrier, ''), recent.created_at, recent.packed_at, recent.shipped_at, recent.confirmed_at,
			COALESCE((SELECT jsonb_agg((s.plan->'parcel') || jsonb_build_object('trackingNumber',s.tracking_number) ORDER BY s.position)
			  FROM order_tapin_parcels s WHERE s.order_id=recent.id`+shipmentScope+`),'[]'::jsonb),
			COALESCE((SELECT jsonb_agg(jsonb_build_object(
				'id', s.id, 'status', COALESCE(s.status, ''), 'carrier', COALESCE(s.carrier, ''),
				'trackingNumber', COALESCE(s.tracking_number, ''), 'shippedAt', s.shipped_at, 'deliveredAt', s.delivered_at,
				'tapinReview', ` + adminTapinReviewSQL + `,
				'tapinReference', CASE WHEN ` + adminTapinReviewSQL + ` THEN s.tapin_register_attempt->>'reference' END,
				'supplierName', CASE WHEN ` + adminTapinReviewSQL + ` THEN (SELECT name FROM suppliers WHERE id=s.supplier_id) END
			) ORDER BY s.created_at, s.id) FROM supplier_shipments s WHERE s.order_id = recent.id` + shipmentScope + `), '[]'::jsonb), ` + itemProjection + `
		FROM (
			SELECT id, order_number, store_name, customer_province, customer_city, status, fulfillment_method, tracking_code,
				tracking_number, carrier, created_at, packed_at, shipped_at, confirmed_at, payment_status
			FROM orders o WHERE ` + strings.Join(conditions, " AND ") + ` ORDER BY o.created_at DESC, o.id DESC LIMIT $1
		) recent ORDER BY recent.created_at DESC, recent.id DESC`
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return page, err
	}
	defer rows.Close()
	for rows.Next() {
		var order AdminTrackedOrder
		var shipments, items []byte
		if err := rows.Scan(&order.ID, &order.OrderNumber, &order.StoreName, &order.Province, &order.City, &order.Status,
			&order.FulfillmentMethod, &order.TrackingCode, &order.TrackingNumber, &order.Carrier,
			&order.CreatedAt, &order.PackedAt, &order.ShippedAt, &order.ConfirmedAt, &order.ShippingParcels, &shipments, &order.PaymentStatus, &items); err != nil {
			return page, err
		}
		if err := json.Unmarshal(shipments, &order.SupplierShipments); err != nil {
			return page, err
		}
		if err := json.Unmarshal(items, &order.SupplierItems); err != nil {
			return page, err
		}
		page.Items = append(page.Items, order)
	}
	if err := rows.Err(); err != nil {
		return page, err
	}
	if len(page.Items) > page.Limit {
		page.Items = page.Items[:page.Limit]
		last := page.Items[len(page.Items)-1]
		page.NextCursor = EncodeCreatedAtCursor(last.CreatedAt, last.ID)
		page.HasMore = true
	}
	return page, nil
}
