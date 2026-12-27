package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/google/uuid"
)

var ErrStoreChangePending = errors.New("a different change is already pending")

type StoreIdentityChange struct {
	ID              string `json:"id"`
	Kind            string `json:"kind"`
	Value           string `json:"value"`
	Status          string `json:"status"`
	RejectionReason string `json:"rejectionReason,omitempty"`
}

type StoreIdentityState struct {
	ID      string                `json:"id"`
	Name    string                `json:"name"`
	Slug    string                `json:"slug"`
	Changes []StoreIdentityChange `json:"changes"`
}

// Read the published identity and the owner's latest decisions in one snapshot.
// Never attach private requests to the public Store DTO.
func (r *StoreRepository) StoreIdentityChanges(ctx context.Context, ownerID, storeID string) (StoreIdentityState, error) {
	var state StoreIdentityState
	var raw []byte
	err := r.db.QueryRowContext(ctx, `
  SELECT s.id,s.name,s.slug,COALESCE((
   SELECT jsonb_agg(to_jsonb(req)) FROM (
    SELECT DISTINCT ON (entity_type) id,entity_type AS kind,requested_data->>'value' AS value,
     status,rejection_reason AS "rejectionReason"
    FROM pending_approvals
    WHERE target_id=s.id AND requested_by=$2 AND entity_type IN ('store_name','store_slug')
    ORDER BY entity_type, (status='pending') DESC, created_at DESC, id DESC
   ) req
  ),'[]'::jsonb)
  FROM stores s WHERE s.id=$1 AND s.owner_user_id::text=$2 AND s.owner_type='dropshipper'`,
		storeID, ownerID).Scan(&state.ID, &state.Name, &state.Slug, &raw)
	if err == nil {
		err = json.Unmarshal(raw, &state.Changes)
	}
	return state, err
}

func (r *StoreRepository) RequestStoreIdentityChange(ctx context.Context, ownerID, storeID, kind, value string) (StoreIdentityChange, error) {
	var change StoreIdentityChange
	if kind != "store_name" && kind != "store_slug" {
		return change, ErrStoreInput
	}
	value, err := normalizeStoreChangeValue(kind, value)
	if err != nil {
		return change, err
	}
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return change, err
	}
	defer tx.Rollback()
	// Serialize submissions for this store. A retry after a lost response
	// gets the same receipt and must not send a second notification.
	var name, slug string
	err = tx.QueryRowContext(ctx, `SELECT name,slug FROM stores
  WHERE id=$1 AND owner_user_id::text=$2 AND owner_type='dropshipper' FOR UPDATE`, storeID, ownerID).Scan(&name, &slug)
	if errors.Is(err, sql.ErrNoRows) {
		return change, ErrStoreForbidden
	}
	if err != nil {
		return change, err
	}
	previous, label := name, "نام"
	if kind == "store_slug" {
		previous, label = slug, "نشانی"
	}
	if previous == value {
		return change, ErrStoreInput
	}
	change.Kind, change.Status = kind, "pending"
	err = tx.QueryRowContext(ctx, `SELECT id,requested_data->>'value' FROM pending_approvals
  WHERE target_id=$1 AND requested_by=$2 AND entity_type=$3 AND status='pending'
  ORDER BY created_at DESC,id DESC LIMIT 1`, storeID, ownerID, kind).Scan(&change.ID, &change.Value)
	if err == nil {
		if change.Value != value {
			return change, ErrStoreChangePending
		}
		return change, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return change, err
	}
	change.ID, change.Value = "req-"+uuid.NewString(), value
	title := fmt.Sprintf("تغییر %s فروشگاه «%s» به «%s»", label, truncateRunes(name, 60), value)
	raw, err := json.Marshal(map[string]string{"storeId": storeID, "storeName": name, "previousValue": previous, "value": value})
	if err != nil {
		return change, err
	}
	_, err = tx.ExecContext(ctx, `INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status)
  VALUES($1,$2,$3,$4,$5,$6,'pending')`, change.ID, kind, storeID, title, raw, ownerID)
	if err != nil {
		return change, err
	}
	if err = tx.Commit(); err != nil {
		return change, err
	}
	notifyManyBestEffort(ctx, r.db, r.storeChangeReviewers(ctx), NotifKindStoreChangeRequested, title,
		"درخواست جدید در صندوق تأییدها منتظر بررسی است.",
		map[string]any{"approval_id": change.ID, "store_id": storeID, "entity_type": kind}, "store_change_requested")
	return change, nil
}

// Match the approval route's active capabilities, including the extra
// super-admin identity check. A user's legacy role alone cannot review.
func (r *StoreRepository) storeChangeReviewers(ctx context.Context) []string {
	rows, err := r.db.QueryContext(ctx, `SELECT u.id, u.mobile, c.capability
		FROM user_capabilities c JOIN users u ON u.id::text=c.user_id::text
		WHERE u.is_active AND c.status='active' AND c.capability IN ('admin','super_admin')`)
	if err != nil {
		log.Print("store_change_reviewer_lookup_failed")
		return nil
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id, mobile, capability string
		if err := rows.Scan(&id, &mobile, &capability); err != nil {
			log.Print("store_change_reviewer_read_failed")
			continue
		}
		if capability == "admin" || accesspolicy.IsSuperAdminMobile(mobile) {
			ids = append(ids, id)
		}
	}
	if rows.Err() != nil {
		log.Print("store_change_reviewer_list_incomplete")
	}
	return ids
}
