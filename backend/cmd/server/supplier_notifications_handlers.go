package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/drup/platform/internal/repository"
)

// Notification inbox read paths.
//
// The SQL + envelope live here in shared helpers so the customer
// handlers (handleT01Notifications / handleT01NotificationsRead in
// customer_handlers.go), the supplier handlers below, and the
// seller/admin/warehouse handlers (role_notifications_handlers.go)
// stay thin wrappers over one implementation. The envelope is the
// same on every role route: {success, notifications, unreadCount},
// including when the outbox table is missing (empty list,
// unreadCount 0) — the missing-table 500 on mark-all (P1-15) is
// fixed by the table guard in markNotificationsReadForUser below.

func listSellerNotifications(ctx context.Context, db *sql.DB, userID string) ([]map[string]interface{}, int, bool, error) {
	filter, args := sellerNotificationFilter()
	return listNotificationsWithFilter(ctx, db, userID, filter, args...)
}

func markSellerNotificationsRead(ctx context.Context, db *sql.DB, userID string, ids []string) (int64, error) {
	filter, args := sellerNotificationFilter()
	return markNotificationsReadWithFilter(ctx, db, userID, ids, filter, args...)
}

func listSupplierNotifications(ctx context.Context, db *sql.DB, userID, supplierID string) ([]map[string]interface{}, int, bool, error) {
	filter, args := supplierNotificationFilter(supplierID)
	return listNotificationsWithFilter(ctx, db, userID, filter, args...)
}

func markSupplierNotificationsRead(ctx context.Context, db *sql.DB, userID, supplierID string, ids []string) (int64, error) {
	filter, args := supplierNotificationFilter(supplierID)
	return markNotificationsReadWithFilter(ctx, db, userID, ids, filter, args...)
}

// listNotificationsForUser reads the outbox rows addressed to one
// recipient, newest first (LIMIT 100), plus the unread count
// (status <> 'read'). The third return value reports whether the
// notification_outbox table exists at all; when it does not, the
// caller answers with an empty list instead of an error.
func listNotificationsForUser(ctx context.Context, db *sql.DB, userID string) ([]map[string]interface{}, int, bool, error) {
	filter, args := inboxPanelFilter("customer")
	return listNotificationsWithFilter(ctx, db, userID, filter, args...)
}

func listNotificationsWithFilter(ctx context.Context, db *sql.DB, userID, kindFilter string, kindArgs ...any) ([]map[string]interface{}, int, bool, error) {
	return listNotificationWindow(ctx, db, userID, kindFilter, false, kindArgs...)
}

func listNotificationWindow(ctx context.Context, db *sql.DB, userID, kindFilter string, includeReviews bool, kindArgs ...any) ([]map[string]interface{}, int, bool, error) {
	if !t01TableExists(ctx, db, "notification_outbox") {
		return nil, 0, false, nil
	}
	filter := warehouseNotificationFilter(ctx, userID) + kindFilter
	args := append([]any{userID}, kindArgs...)
	var unreadCount int
	if err := db.QueryRowContext(ctx,
		`SELECT COUNT(*) FROM notification_outbox
		WHERE recipient_user_id = $1::uuid AND status <> 'read'`+filter, args...).Scan(&unreadCount); err != nil {
		return nil, 0, true, err
	}
	scope := ` FROM notification_outbox WHERE recipient_user_id = $1::uuid` + filter
	query := `SELECT id, kind, title, body, payload, status, created_at, sent_at, false` + scope + ` ORDER BY created_at DESC, id DESC LIMIT 100`
	if includeReviews {
		// Preserve the latest 100 notifications and include exactly one link per
		// pending review outside that window. Both branches share the panel and
		// recipient predicate. Reading a notice must not hide the pending review.
		query = `WITH visible AS (
		  SELECT id, created_at, CASE WHEN kind IN ('approval_requested','store_change_requested')
		    THEN payload->>'approval_id' END AS receipt` + scope + `
		), recent AS (
		  SELECT id FROM visible ORDER BY created_at DESC, id DESC LIMIT 100
		), open_reviews AS (
		  SELECT DISTINCT ON (v.receipt) v.id FROM visible v
		  JOIN pending_approvals a ON a.id=v.receipt AND a.status='pending'
		  ORDER BY v.receipt, v.created_at DESC, v.id DESC
		)
		SELECT n.id,n.kind,n.title,n.body,n.payload,n.status,n.created_at,n.sent_at,o.id IS NOT NULL
		FROM (SELECT id FROM recent UNION SELECT id FROM open_reviews) chosen
		JOIN notification_outbox n ON n.id=chosen.id
		LEFT JOIN open_reviews o ON o.id=chosen.id
		ORDER BY n.created_at DESC,n.id DESC`
	}
	rows, err := db.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, 0, true, err
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, kind, title, body, payload, status string
		var created time.Time
		var sentAt sql.NullTime
		var actionable bool
		if err := rows.Scan(&id, &kind, &title, &body, &payload, &status, &created, &sentAt, &actionable); err != nil {
			return nil, 0, true, err
		}
		item := map[string]interface{}{
			"id": id, "kind": kind, "title": title, "body": body,
			"payload": json.RawMessage(payload),
			"status":  status, "createdAt": created.Format(time.RFC3339),
		}
		if actionable {
			item["pendingApproval"] = true
		}
		if sentAt.Valid {
			item["sentAt"] = sentAt.Time.Format(time.RFC3339)
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, true, err
	}
	return out, unreadCount, true, nil
}

// markNotificationsReadForUser flips outbox rows to 'read' for one
// recipient only. ids empty means mark-all (pending + sent rows);
// otherwise each id is flipped individually. The UPDATE is
// idempotent: already-read rows match nothing and report updated 0,
// which the client must treat as success, not an error.
// P1-15: the table-existence guard covers BOTH paths — the old
// mark-all path ran its UPDATE unguarded and 500d when
// notification_outbox did not exist, while the single-id path
// already guarded. A missing table now answers success + updated 0.
func markNotificationsReadForUser(ctx context.Context, db *sql.DB, userID string, ids []string) (int64, error) {
	filter, args := inboxPanelFilter("customer")
	return markNotificationsReadWithFilter(ctx, db, userID, ids, filter, args...)
}

func markNotificationsReadWithFilter(ctx context.Context, db *sql.DB, userID string, ids []string, kindFilter string, kindArgs ...any) (int64, error) {
	if !t01TableExists(ctx, db, "notification_outbox") {
		return 0, nil
	}
	filter := warehouseNotificationFilter(ctx, userID) + kindFilter
	args := append([]any{userID}, kindArgs...)
	if len(ids) == 0 {
		// Mark-all (live client POSTs with no body). Scoped to the
		// caller only; pending rows are included because no
		// pending->sent worker exists in this tree.
		res, err := db.ExecContext(ctx,
			`UPDATE notification_outbox SET status = 'read', read_at = NOW()
			WHERE recipient_user_id = $1::uuid AND status IN ('pending', 'sent')`+filter, args...)
		if err != nil {
			return 0, err
		}
		updated, _ := res.RowsAffected()
		return updated, nil
	}
	var updated int64
	// The ID is bound after the recipient and any filter parameters.
	args = append(args, nil)
	idPredicate := fmt.Sprintf(" AND id = $%d", len(args))
	for _, id := range ids {
		args[len(args)-1] = id
		res, err := db.ExecContext(ctx,
			`UPDATE notification_outbox SET status = 'read', read_at = NOW()
			WHERE recipient_user_id = $1::uuid AND status IN ('pending', 'sent')`+filter+idPredicate, args...)
		if err != nil {
			return updated, err
		}
		n, _ := res.RowsAffected()
		updated += n
	}
	return updated, nil
}

func notificationSupplierID(r *http.Request, db *sql.DB, userID string) (string, error) {
	if supplierID, ok := r.Context().Value(supplierIDKey).(string); ok {
		return supplierID, nil
	}
	// The middleware's admin bypass does not resolve a supplier account.
	// An admin with supplier membership may use their own supplier inbox.
	supplierID, _, active, err := repository.NewSupplierRepository(db).GetSupplierAccess(r.Context(), userID)
	if !active {
		return "", err
	}
	return supplierID, err
}

// handleSupplierNotifications serves the caller's personal supplier inbox.
func handleSupplierNotifications(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	userID := t01ClaimsUserID(r)
	if userID == "" {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}
	supplierID, err := notificationSupplierID(r, db, userID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	items, unreadCount, exists, err := listSupplierNotifications(notificationContext(r), db, userID, supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if !exists {
		// P1-15: the missing-table envelope matches the normal one
		// (success + unreadCount), so clients never have to branch.
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "notifications": []interface{}{}, "unreadCount": 0})
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "notifications": items, "unreadCount": unreadCount})
}

// handleSupplierNotificationsRead serves POST
// /api/v1/supplier/notifications/read. Accepts {id}, {ids}, or an
// empty body (= mark-all), scoped to the caller.
func handleSupplierNotificationsRead(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	userID := t01ClaimsUserID(r)
	if userID == "" {
		http.Error(w, `{"error":"Unauthorized"}`, http.StatusUnauthorized)
		return
	}
	var req struct {
		ID  string   `json:"id"`
		IDs []string `json:"ids"`
	}
	if r.ContentLength != 0 && !t01DecodeJSON(w, r, &req) {
		return
	}
	ids := req.IDs
	if req.ID != "" {
		ids = append(ids, req.ID)
	}
	supplierID, err := notificationSupplierID(r, db, userID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	updated, err := markSupplierNotificationsRead(notificationContext(r), db, userID, supplierID, ids)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "updated": updated})
}
