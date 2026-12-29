package repository

import (
	"context"
	"database/sql"
	"errors"
	"strings"

	"github.com/drup/platform/internal/tapin"
)

// Read both the account and its pickup geography in one snapshot. A missing
// profile must never fall through to the supplier account or default warehouse.
func (r *TapinRepository) WarehouseTapin(ctx context.Context, supplierID, id string, activeOnly bool) (SupplierTapinCredentials, SupplierOriginWarehouse, error) {
	var w SupplierOriginWarehouse
	var stored string
	creds := SupplierTapinCredentials{SupplierID: supplierID, WarehouseID: id}
	err := r.db.QueryRowContext(ctx, `SELECT id,name,COALESCE(tapin_province_id,0),COALESCE(tapin_city_id,0),
 COALESCE(tapin_shop_id,''),COALESCE(tapin_token_encrypted,'')
 FROM supplier_warehouses WHERE supplier_id=$1 AND id=$2 AND (is_active OR NOT $3)`, supplierID, id, activeOnly).Scan(&w.ID, &w.Name, &w.TapinProvinceID, &w.TapinCityID, &creds.ShopID, &stored)
	if err == sql.ErrNoRows {
		return creds, w, nil
	}
	if err != nil || stored == "" {
		return creds, w, err
	}
	if !strings.HasPrefix(stored, tapin.TokenCipherPrefix) {
		return creds, w, errors.New("invalid warehouse credential format")
	}
	creds.Token, _, err = r.decodeStoredToken(stored)
	return creds, w, err
}

// Only shipments registered before warehouse accounts existed can have a
// recorded provider attempt without a warehouse ID.
func (r *TapinRepository) RegistrationCredentials(ctx context.Context, supplierID, id string) (SupplierTapinCredentials, error) {
	if id == "" {
		return r.GetSupplierCredentials(ctx, supplierID)
	}
	creds, _, err := r.WarehouseTapin(ctx, supplierID, id, false)
	return creds, err
}

// CentralPickup uses the allocated active platform site, never a supplier default.
func (r *TapinRepository) CentralPickup(ctx context.Context, id, shop, token string) (SupplierTapinCredentials, SupplierOriginWarehouse, error) {
	var w SupplierOriginWarehouse
	creds := SupplierTapinCredentials{WarehouseID: id, ShopID: shop, Token: token}
	err := r.db.QueryRowContext(ctx, `SELECT id,name,COALESCE(tapin_province_id,0),COALESCE(tapin_city_id,0) FROM warehouses WHERE id=$1 AND is_active`, id).Scan(&w.ID, &w.Name, &w.TapinProvinceID, &w.TapinCityID)
	if err != nil {
		return SupplierTapinCredentials{}, w, err
	}
	if shop == "" && token == "" {
		creds.ShopID, creds.Token, err = r.GetPlatformPostCatalogueCredentials(ctx)
	}
	return creds, w, err
}
