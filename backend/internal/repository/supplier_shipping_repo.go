package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/lib/pq"
)

var ErrShipmentState = errors.New("shipment is not ready for shipping")

var ErrShipmentNotPending = errors.New("shipment is not pending")
var ErrTrackingNumberInUse = errors.New("tracking number is already used by another shipment")
var ErrShipmentTapinRegistrationPending = errors.New("shipment has an unresolved Tapin registration")

// Preserve legacy order URLs only if exactly one shipment is addressable.
const supplierParcelSelector = ` FROM supplier_shipments s WHERE supplier_id=$2 AND
    (s.id=$1 OR (s.order_id=$1 AND NOT EXISTS (
        SELECT 1 FROM supplier_shipments sibling WHERE sibling.order_id=s.order_id
        AND sibling.supplier_id=s.supplier_id AND sibling.id<>s.id)))`

// SubmitShipping updates only the caller's shipment, and advances the whole
// order only when every direct shipment is sent and there are no warehouse items.
func (r *SupplierShipmentRepository) SubmitShipping(ctx context.Context, supplierID, id, carrier, tracking, actor string) error {
	return r.submitShipping(ctx, supplierID, id, carrier, tracking, actor, nil)
}

type TapinRegistration struct {
	Service         string
	BoxID           string
	Status          int
	Attempt         *TapinRegisterAttempt
	ProviderOrderID string
}

func (r *SupplierShipmentRepository) SubmitTapinShipping(ctx context.Context, supplierID, shipmentID, tracking, actor string, registration TapinRegistration) error {
	return r.submitShipping(ctx, supplierID, shipmentID, "tapin-"+registration.Service, tracking, actor, &registration)
}

func (r *SupplierShipmentRepository) PrepareShipping(ctx context.Context, supplierID, id, carrier, tracking, actor string, tapinRegistration *TapinRegistration) error {
	return r.submitShipping(ctx, supplierID, id, carrier, tracking, actor, tapinRegistration, "prepare")
}

func (r *SupplierShipmentRepository) ConfirmHandover(ctx context.Context, supplierID, id, actor string) error {
	return r.submitShipping(ctx, supplierID, id, "", "", actor, nil, "handover")
}

func (r *SupplierShipmentRepository) submitShipping(ctx context.Context, supplierID, id, carrier, tracking, actor string, tapinRegistration *TapinRegistration, steps ...string) error {
	step := ""
	if len(steps) != 0 {
		step = steps[0]
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var orderID string
	if err := tx.QueryRowContext(ctx, `SELECT order_id`+supplierParcelSelector, id, supplierID).Scan(&orderID); err != nil {
		return err
	}
	if err := assertOrderDispatchAllowedTx(ctx, tx, orderID); err != nil {
		return err
	}
	var orderStatus, paymentStatus string
	if err := tx.QueryRowContext(ctx, `SELECT status, payment_status FROM orders WHERE id = $1 FOR UPDATE`, orderID).Scan(&orderStatus, &paymentStatus); err != nil {
		return err
	}
	if paymentStatus != "paid" || orderStatus == "cancelled" {
		return ErrShipmentState
	}
	var shipmentID, status, savedCarrier, savedTracking string
	var tapinAttempted bool
	if err := tx.QueryRowContext(ctx, `SELECT id, status, tapin_register_attempted_at IS NOT NULL, COALESCE(carrier,''), COALESCE(tracking_number,'')`+supplierParcelSelector+` FOR UPDATE`, id, supplierID).Scan(&shipmentID, &status, &tapinAttempted, &savedCarrier, &savedTracking); err != nil {
		return err
	}
	if step != "handover" && tapinRegistration == nil && tapinAttempted {
		return ErrShipmentTapinRegistrationPending
	}
	next, action := "shipped", "marked_shipped"
	switch step {
	case "prepare":
		if status == "ready" && savedCarrier == carrier && savedTracking == tracking {
			return nil
		}
		if status != "processing" || strings.TrimSpace(tracking) == "" || strings.TrimSpace(carrier) == "" {
			return ErrShipmentState
		}
		next, action = "ready", "tracking_registered"
	case "handover":
		if status == "shipped" || status == "in_transit" || status == "delivered" {
			return nil
		}
		if status != "ready" || strings.TrimSpace(savedTracking) == "" || strings.TrimSpace(savedCarrier) == "" {
			return ErrShipmentState
		}
		carrier, tracking = savedCarrier, savedTracking
	default:
		if status != "pending" && status != "processing" {
			return ErrShipmentState
		}
	}
	if step == "prepare" && tapinRegistration != nil && !tapinAttempted {
		return ErrShipmentState
	}
	if tapinRegistration != nil && tapinRegistration.Attempt != nil {
		data, err := json.Marshal(tapinRegistration.Attempt)
		if err != nil {
			return err
		}
		var matches bool
		if err := tx.QueryRowContext(ctx, `SELECT tapin_register_attempted_at IS NOT NULL AND COALESCE(tapin_register_attempt = $2::jsonb, false)
			FROM supplier_shipments WHERE id=$1`, shipmentID, string(data)).Scan(&matches); err != nil {
			return err
		}
		if !matches {
			return ErrShipmentState
		}
	}
	if _, err := tx.ExecContext(ctx, `UPDATE supplier_shipments SET status = $5::text, carrier = $1, tracking_number = $2, shipped_at = CASE WHEN $5::text = 'shipped' THEN NOW() ELSE shipped_at END, updated_at = NOW() WHERE id = $3 AND supplier_id = $4`, carrier, tracking, shipmentID, supplierID, next); err != nil {
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Code == "23505" && pgErr.Constraint == "idx_supplier_shipments_tracking" {
			return ErrTrackingNumberInUse
		}
		return err
	}
	if tapinRegistration != nil {
		if err := recordTapinRegistration(ctx, tx, shipmentID, tapinRegistration.Service, tapinRegistration.BoxID, tapinRegistration.Status, tapinRegistration.ProviderOrderID); err != nil {
			return err
		}
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO supplier_shipment_audit_logs (id, shipment_id, actor_user_id, action, timestamp) VALUES ($1, $2, $3, $4, NOW())`, uuid.NewString(), shipmentID, actor, action); err != nil {
		return err
	}
	if next == "ready" {
		return tx.Commit()
	}
	orderShipped, err := updateDirectOrderShippedTx(ctx, tx, orderID, tracking)
	if err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// P0-4 (best-effort): direct-ship — the customer is told the order
	// shipped, with tracking, like the warehouse ShipOrder row. Only
	// when the order actually flipped to shipped.
	if orderShipped {
		r.notifyDirectOrderShipped(ctx, orderID, tracking)
	}
	return nil
}

func updateDirectOrderShippedTx(ctx context.Context, tx *sql.Tx, orderID, tracking string) (bool, error) {
	result, err := tx.ExecContext(ctx, `UPDATE orders SET status = 'shipped', tracking_code = $1, shipped_at = COALESCE(shipped_at, NOW()), updated_at = NOW() WHERE id = $2 AND fulfillment_method = 'supplier_direct' AND status IN ('pending','processing') AND NOT EXISTS (SELECT 1 FROM supplier_shipments WHERE order_id = $2 AND status NOT IN ('shipped','in_transit','delivered'))`, tracking, orderID)
	if err != nil {
		return false, err
	}
	changed, err := result.RowsAffected()
	return changed != 0, err
}

func (r *SupplierShipmentRepository) notifyDirectOrderShipped(ctx context.Context, orderID, tracking string) {
	if o, oerr := loadOrderNotifyCtx(ctx, r.db, orderID); oerr == nil && o.Status == "shipped" && o.CustomerID != "" {
		notifyBestEffort(ctx, r.db, o.CustomerID, NotifKindOrderStatus,
			fmt.Sprintf("سفارش %s ارسال شد", o.OrderNumber),
			fmt.Sprintf("سفارش %s ارسال شد و در راه است. کد رهگیری: %s", o.OrderNumber, tracking),
			o.payload("shipped"), "direct_ship_customer")
	}
}

func (r *SupplierShipmentRepository) AcceptShipment(ctx context.Context, supplierID, id, actor string) error {
	return r.reviewShipmentStock(ctx, supplierID, id, actor, "processing", "accepted")
}

func (r *SupplierShipmentRepository) ReportShipmentShortage(ctx context.Context, supplierID, id, actor string) error {
	return r.reviewShipmentStock(ctx, supplierID, id, actor, "stock_issue", "inventory_shortage")
}

func (r *SupplierShipmentRepository) reviewShipmentStock(ctx context.Context, supplierID, id, actor, next, action string) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var shipmentID, orderID string
	if err := tx.QueryRowContext(ctx, `SELECT id, order_id`+supplierParcelSelector, id, supplierID).Scan(&shipmentID, &orderID); err != nil {
		return err
	}
	// Cancellation and dispatch acquire the order guard before any shipment.
	// Check payment and cancellation while holding that same guard.
	if err := lockFulfillmentOrderTx(ctx, tx, orderID); err != nil {
		return err
	}
	var orderStatus, paymentStatus string
	if err := tx.QueryRowContext(ctx, `SELECT status, payment_status FROM orders WHERE id = $1`, orderID).Scan(&orderStatus, &paymentStatus); err != nil {
		return err
	}
	if paymentStatus != "paid" || orderStatus == "cancelled" {
		return ErrShipmentState
	}
	var status string
	if err := tx.QueryRowContext(ctx, `SELECT status FROM supplier_shipments WHERE id = $1 AND supplier_id = $2 FOR UPDATE`, shipmentID, supplierID).Scan(&status); err != nil {
		return err
	}
	if status == "stock_issue" && next == "stock_issue" {
		return nil
	}
	if status != "pending" && status != "stock_issue" {
		return ErrShipmentNotPending
	}
	if _, err := tx.ExecContext(ctx, `UPDATE supplier_shipments SET status = $3, updated_at = NOW() WHERE id = $1 AND supplier_id = $2`, shipmentID, supplierID, next); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO supplier_shipment_audit_logs (id, shipment_id, actor_user_id, action, timestamp) VALUES ($1, $2, $3, $4, NOW())`, uuid.NewString(), shipmentID, actor, action); err != nil {
		return err
	}
	if next == "stock_issue" {
		var orderNumber string
		if err := tx.QueryRowContext(ctx, `SELECT order_number FROM orders WHERE id=$1`, orderID).Scan(&orderNumber); err != nil {
			return err
		}
		if err := insertSupplierAuditTx(ctx, tx, supplierID, "inventory_shortage", map[string]interface{}{
			"supplier_id": supplierID, "order_id": orderID, "shipment_id": shipmentID, "actor_id": actor,
			"reason": "مغایرت موجودی در سفارش " + orderNumber,
		}); err != nil {
			return err
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	// P1-5 (best-effort): supplier accepted the order - customer.
	if next == "processing" {
		notifySupplierAccepted(ctx, r.db, orderID, "")
	}
	return nil
}

func (r *SupplierShipmentRepository) SupplierItemCount(ctx context.Context, orderID, supplierID string) (int, error) {
	var count int
	err := r.db.QueryRowContext(ctx, `SELECT COALESCE(SUM(oi.quantity), 0) FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE oi.order_id = $1 AND p.supplier_id = $2`, orderID, supplierID).Scan(&count)
	if err != nil {
		return 0, fmt.Errorf("count supplier items: %w", err)
	}
	return count, nil
}

func IsMissingShipment(err error) bool { return errors.Is(err, sql.ErrNoRows) }
