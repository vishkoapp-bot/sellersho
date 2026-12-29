package repository

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/google/uuid"
)

type AdminProductSnapshot struct {
	Product  json.RawMessage          `json:"product"`
	Details  json.RawMessage          `json:"details"`
	Models   []SupplierProductVariant `json:"models"`
	Photos   []SupplierProductImage   `json:"photos"`
	Version  string                   `json:"version"`
	supplier string
}

var ErrProductEditConflict = errors.New("این کالا پس از باز شدن فرم تغییر کرده است. فرم را دوباره باز کنید.")

// Read from one database snapshot. No supplier identity or ownership flag comes from the browser.
func (r *SupplierRepository) adminSnapshot(ctx context.Context, tx *sql.Tx, id string) (*AdminProductSnapshot, error) {
	s := &AdminProductSnapshot{Models: []SupplierProductVariant{}}
	var owner sql.NullString
	err := tx.QueryRowContext(ctx, `SELECT supplier_id,jsonb_build_object('id',id,'title',title,'imageUrl',image_url,'supplierId',coalesce(supplier_id,''),'isActive',is_active,'supplierBaseCost',supplier_base_cost,'stock',stock,'supplyOption',coalesce(supply_option,'1day'),'originSupplierWarehouseId',origin_supplier_warehouse_id,'schemaVersion',schema_version,'productType',product_type,'productSchema',attribute_schema) FROM products WHERE id=$1`, id).Scan(&owner, &s.Product)
	if err != nil {
		return nil, err
	}
	s.supplier = owner.String
	s.Details, err = readAmendmentDetails(ctx, tx, owner, id)
	if err != nil {
		return nil, err
	}
	if owner.Valid {
		s.Models, err = r.ListProductVariants(context.WithValue(ctx, productWriteKey{}, tx), s.supplier, id)
		if err != nil {
			return nil, err
		}
	}
	s.Photos, err = readSupplierGalleryImages(tx.QueryContext(ctx, supplierProductGalleryQuery, id))
	if err != nil {
		return nil, err
	}
	raw, err := json.Marshal(s)
	if err != nil {
		return nil, err
	}
	s.Version = fmt.Sprintf("%x", sha256.Sum256(raw))
	return s, nil
}

func (r *SupplierRepository) ReadAdminProduct(ctx context.Context, id string) (*AdminProductSnapshot, error) {
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{ReadOnly: true, Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	return r.adminSnapshot(ctx, tx, id)
}

func (s *AdminProductSnapshot) SupplierID() string { return s.supplier }

func (r *SupplierRepository) SaveAdminProduct(ctx context.Context, a ProductAmendment, version string, active *bool, apply ApplyAmendment) error {
	if a.Actor == "" || a.Product == "" || a.Operation != "revision" || a.Method != "PUT" {
		return ErrInvalidProductDetails
	}
	tx, err := r.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	var owner sql.NullString
	if err = tx.QueryRowContext(ctx, "SELECT supplier_id FROM products WHERE id=$1", a.Product).Scan(&owner); err != nil {
		return err
	}
	if owner.Valid {
		var locked string
		if err = tx.QueryRowContext(ctx, "SELECT id FROM suppliers WHERE id=$1 FOR NO KEY UPDATE", owner.String).Scan(&locked); err != nil {
			return err
		}
	}
	if err = tx.QueryRowContext(ctx, "SELECT supplier_id FROM products WHERE id=$1 FOR UPDATE", a.Product).Scan(&owner); err != nil {
		return err
	}
	s, err := r.adminSnapshot(ctx, tx, a.Product)
	if err != nil {
		return err
	}
	if s.Version != version {
		return ErrProductEditConflict
	}
	var parts []ProductAmendment
	if len(a.Changes) > 0 {
		a.directAdmin = true
		parts, err = a.RevisionParts()
		if err != nil {
			return err
		}
		if owner.Valid {
			if _, err = amendmentBaseline(ctx, tx, s.supplier, &a); err != nil {
				return err
			}
		}
	}
	if active != nil {
		body, _ := json.Marshal(map[string]bool{"isActive": *active})
		parts = append(parts, ProductAmendment{Actor: a.Actor, Product: a.Product, Method: "PUT", Operation: "availability", Changes: body})
	}
	if len(parts) == 0 {
		return ErrInvalidProductDetails
	}
	ctx = context.WithValue(ctx, productWriteKey{}, tx)
	for _, part := range parts {
		if !owner.Valid {
			switch part.Operation {
			case "gallery":
			case "details":
				var old, next SupplierDetails
				if json.Unmarshal(s.Details, &old) != nil || json.Unmarshal(part.Changes, &next) != nil || old.Fulfillment != next.Fulfillment || old.Preparation != next.Preparation {
					return ErrInvalidProductDetails
				}
			default:
				return ErrInvalidProductDetails
			}
		}
		if err = apply(ctx, s.supplier, part); err != nil {
			return err
		}
	}
	audit, err := json.Marshal(map[string]any{"productId": a.Product, "previous": s, "changes": parts})
	if err != nil {
		return err
	}
	if _, err = tx.ExecContext(ctx, `INSERT INTO audit_logs(id,timestamp,operator,action,category,details) VALUES($1,now(),$2,'product.edit','catalog',$3)`, uuid.NewString(), a.Actor, string(audit)); err != nil {
		return err
	}
	return tx.Commit()
}
