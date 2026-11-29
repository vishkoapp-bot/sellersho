package repository

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// SellerReturn contains the return, line snapshots, and recorded financial
// effects the owner needs for follow-up.
type SellerReturn struct {
	ID                   string             `json:"id"`
	OrderID              string             `json:"orderId"`
	OrderNumber          string             `json:"orderNumber"`
	ReturnCode           string             `json:"returnCode,omitempty"`
	Status               string             `json:"status"`
	CreatedAt            time.Time          `json:"createdAt"`
	TrackingNumber       string             `json:"trackingNumber,omitempty"`
	Items                []SellerReturnItem `json:"items"`
	ReturnShippingAmount *int64             `json:"returnShippingAmount,omitempty"`
	ReturnShippingBearer string             `json:"returnShippingBearer,omitempty"`
	RefundedAmount       *int64             `json:"refundedAmount,omitempty"`
	WalletCreditedAmount *int64             `json:"walletCreditedAmount,omitempty"`
	ProfitLocked         bool               `json:"profitLocked"`
	ProfitReducedAmount  int64              `json:"profitReducedAmount"`
}

type SellerReturnItem struct {
	ID           string `json:"id"`
	ProductTitle string `json:"productTitle"`
	VariantName  string `json:"variantName"`
	Qty          int    `json:"qty"`
	QCStatus     string `json:"qcStatus"`
}

// sellerSearchPredicate compares literal substrings with case, digit, and
// Arabic/Persian letter normalization on both sides. Columns come from
// callers' fixed SQL and the entered text is a bound parameter.
func sellerSearchPredicate(param int, columns ...string) string {
	normalize := func(value string) string {
		return "LOWER(TRANSLATE(" + value + ", '۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩يك', '01234567890123456789یک'))"
	}
	search := normalize(fmt.Sprintf("$%d::text", param))
	predicates := make([]string, 0, len(columns))
	for _, column := range columns {
		predicates = append(predicates, "STRPOS("+normalize(column)+", "+search+") > 0")
	}
	return "(" + strings.Join(predicates, " OR ") + ")"
}

func (r *OrderRepository) GetSellerReturnsPage(ctx context.Context, storeID string, opts ListPageOptions, search string) (ListPage[SellerReturn], error) {
	limit := NormalizeListLimit(opts.Limit)
	filter := "WHERE o.store_id = $1"
	args := []any{storeID}
	if search = strings.TrimSpace(search); search != "" {
		filter += " AND " + sellerSearchPredicate(len(args)+1, "cr.return_code", "o.order_number")
		args = append(args, search)
	}
	if opts.Cursor != "" {
		at, id, err := DecodeCreatedAtCursor(opts.Cursor)
		if err != nil {
			return ListPage[SellerReturn]{}, err
		}
		if _, err := uuid.Parse(id); err != nil {
			return ListPage[SellerReturn]{}, fmt.Errorf("invalid cursor: %w", err)
		}
		filter += fmt.Sprintf(" AND (cr.created_at, cr.id) < ($%d::timestamptz, $%d::uuid)", len(args)+1, len(args)+2)
		args = append(args, at, id)
	}
	query := `
		WITH page AS (
			SELECT cr.id, cr.order_id, o.order_number, cr.return_code, cr.status, cr.created_at,
			       cr.tracking_number, cr.return_shipping_amount, cr.return_shipping_bearer, cr.return_shipping_settled_at,
			       (cr.status IN ('requested', 'approved', 'shipped', 'received') AND
			        o.payment_status = 'paid' AND NOT COALESCE(o.profit_released, FALSE) AND o.dropshipper_profit > 0) AS profit_locked
			FROM customer_returns cr
			JOIN orders o ON o.id = cr.order_id
			` + filter + fmt.Sprintf(`
			ORDER BY cr.created_at DESC, cr.id DESC LIMIT $%d
		)
		SELECT page.id, page.order_id, page.order_number, COALESCE(page.return_code, ''), page.status,
		       page.created_at, COALESCE(page.tracking_number, ''), page.return_shipping_amount,
		       COALESCE(page.return_shipping_bearer, ''), page.profit_locked, lines.items,
		       refunds.amount, CASE
		          WHEN page.return_shipping_amount IS NULL THEN refunds.amount
		          WHEN page.return_shipping_settled_at IS NOT NULL THEN refunds.amount + shipping.adjustment
		       END,
		       COALESCE(reversals.amount, 0)
		FROM page
		CROSS JOIN LATERAL (
			SELECT COALESCE(jsonb_agg(jsonb_build_object(
			        'id', ri.id, 'qty', ri.qty, 'qcStatus', ri.qc_status,
			        'productTitle', COALESCE(NULLIF(to_jsonb(oi)->>'product_title_snapshot', ''), p.title, ''),
			        'variantName', COALESCE(oi.variant_name, '')) ORDER BY ri.id), '[]'::jsonb) AS items
			FROM return_items ri
			LEFT JOIN order_items oi ON oi.id::text = ri.order_item_id AND oi.order_id = page.order_id
			LEFT JOIN products p ON p.id = oi.product_id
			WHERE ri.return_id = page.id
		) lines
		CROSS JOIN LATERAL (
			SELECT SUM(c.amount_toman) AS amount
			FROM order_refund_obligations o JOIN order_refund_wallet_credits c ON c.obligation_id = o.id
			WHERE o.purpose = 'customer_return' AND o.business_id = page.id::text AND o.order_id = page.order_id
		) refunds
		CROSS JOIN LATERAL (
			SELECT COALESCE(SUM(CASE WHEN bearer = 'supplier' THEN amount ELSE -amount END), 0) AS adjustment
			FROM customer_return_shipping_charges WHERE return_id = page.id AND bearer IN ('supplier', 'customer')
		) shipping
		CROSS JOIN LATERAL (
			SELECT SUM(CASE WHEN operation = 'debit' THEN amount ELSE -amount END) AS amount
			FROM customer_return_financial_events
			WHERE return_id = page.id AND order_id = page.order_id AND store_id = $1 AND component = 'seller_profit'
		) reversals
		ORDER BY page.created_at DESC, page.id DESC`, len(args)+1)
	args = append(args, limit+1)
	rows, err := r.db.QueryContext(ctx, query, args...)
	if err != nil {
		return ListPage[SellerReturn]{}, err
	}
	defer rows.Close()

	page := ListPage[SellerReturn]{Items: []SellerReturn{}, Limit: limit}
	for rows.Next() {
		if len(page.Items) == limit {
			last := page.Items[len(page.Items)-1]
			page.NextCursor = EncodeCreatedAtCursor(last.CreatedAt, last.ID)
			page.HasMore = true
			break
		}
		var row SellerReturn
		var items []byte
		if err := rows.Scan(&row.ID, &row.OrderID, &row.OrderNumber, &row.ReturnCode, &row.Status, &row.CreatedAt,
			&row.TrackingNumber, &row.ReturnShippingAmount, &row.ReturnShippingBearer, &row.ProfitLocked, &items,
			&row.RefundedAmount, &row.WalletCreditedAmount, &row.ProfitReducedAmount); err != nil {
			return ListPage[SellerReturn]{}, err
		}
		if err := json.Unmarshal(items, &row.Items); err != nil {
			return ListPage[SellerReturn]{}, err
		}
		page.Items = append(page.Items, row)
	}
	return page, rows.Err()
}
