package repository

import (
	"context"
	"encoding/json"
	"errors"
	"github.com/drup/platform/internal/domain"
)

type QuotedParcel struct {
	Position int
	domain.ShippingPlan
}

func (r *TapinRepository) QuotedParcels(ctx context.Context, order, supplier string) ([]QuotedParcel, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT position,plan FROM order_tapin_parcels WHERE order_id=$1 AND supplier_id=$2 ORDER BY position`, order, supplier)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var plans []QuotedParcel
	for rows.Next() {
		var p QuotedParcel
		var data []byte
		if err = rows.Scan(&p.Position, &data); err != nil {
			return nil, err
		}
		if err = json.Unmarshal(data, &p.ShippingPlan); err != nil {
			return nil, err
		}
		plans = append(plans, p)
	}
	return plans, rows.Err()
}

func (r *TapinRepository) RecordParcel(ctx context.Context, order, supplier string, position int, providerID, tracking string) error {
	result, err := r.db.ExecContext(ctx, `UPDATE order_tapin_parcels SET provider_order_id=$4,tracking_number=$5 WHERE order_id=$1 AND supplier_id=$2 AND position=$3 AND tracking_number IS NULL`, order, supplier, position, providerID, tracking)
	if err != nil {
		return err
	}
	if n, e := result.RowsAffected(); e != nil || n != 1 {
		return errors.New("parcel was already recorded or not quoted")
	}
	return nil
}

func (r *TapinRepository) PostLabelIDs(ctx context.Context, shipment, supplier string) ([]string, error) {
	rows, err := r.db.QueryContext(ctx, `SELECT p.provider_order_id FROM order_tapin_parcels p JOIN supplier_shipments s ON s.order_id=p.order_id AND s.supplier_id=p.supplier_id WHERE s.id=$1 AND s.supplier_id=$2 AND p.plan->'parcel'->>'service'='post' ORDER BY p.position`, shipment, supplier)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err = rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}
