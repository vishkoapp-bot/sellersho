package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strings"
	"time"
)

type reviewQueueItem struct {
	ID            string    `json:"id"`
	ProductID     string    `json:"productId"`
	ProductTitle  string    `json:"productTitle"`
	StoreID       string    `json:"storeId"`
	StoreName     string    `json:"storeName"`
	DisplayName   string    `json:"displayName"`
	Rating        int       `json:"rating"`
	Body          string    `json:"body"`
	Status        string    `json:"status"`
	Reason        string    `json:"reason,omitempty"`
	Verified      bool      `json:"isVerifiedBuyer"`
	CreatedAt     time.Time `json:"createdAt"`
	ReportCount   int       `json:"reportCount,omitempty"`
	ReportReasons []string  `json:"reportReasons,omitempty"`
	CanBlock      bool      `json:"canBlock,omitempty"`
	Blocked       bool      `json:"blocked,omitempty"`
	BlockReason   string    `json:"blockReason,omitempty"`
}

func handleAdminReviewList(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	handleReviewQueue(w, r, db, true)
}

func handleReviewQueue(w http.ResponseWriter, r *http.Request, db *sql.DB, admin bool) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	actor := reviewActor(w, r)
	if actor == "" {
		return
	}
	storeID := strings.TrimSpace(r.URL.Query().Get("storeId"))
	if !admin && storeID == "" {
		reviewError(w, http.StatusBadRequest, "فروشگاه مشخص نشده است.")
		return
	}
	filter := strings.TrimSpace(r.URL.Query().Get("status"))
	switch filter {
	case "", "all", "published", "pending", "rejected", "hidden":
	case "reported", "deleted", "blocked":
		if !admin {
			reviewError(w, http.StatusForbidden, "دسترسی ندارید.")
			return
		}
	default:
		reviewError(w, http.StatusBadRequest, "وضعیت نظر معتبر نیست.")
		return
	}
	limit, offset := reviewPagination(r)
	// Restrict both the selected store and its owner in the query itself.
	// Reports and moderation details never leave the admin boundary.
	rows, err := db.QueryContext(r.Context(), `
        WITH page AS (
            SELECT r.id, r.product_id, p.title, COALESCE(r.store_id,'') AS store_id,
                COALESCE(s.name,'') AS store_name,
                CASE WHEN r.verified_at IS NOT NULL THEN r.customer_display_name ELSE COALESCE(u.full_name,'') END AS author,
                r.rating, COALESCE(r.comment,r.body,''), r.status,
                CASE WHEN $1 OR r.status='rejected' THEN COALESCE(r.moderation_reason,'') ELSE '' END AS reason,
                r.verified_at IS NOT NULL AS verified, r.created_at,
                $1 AND u.id IS NOT NULL AS can_block, $1 AND b.user_id IS NOT NULL AS blocked,
                CASE WHEN $1 THEN COALESCE(b.reason,'') ELSE '' END AS block_reason
            FROM product_reviews r
            JOIN products p ON p.id=r.product_id
            LEFT JOIN stores s ON s.id=r.store_id
            LEFT JOIN users u ON u.id=COALESCE(r.customer_id, CASE WHEN r.user_id ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN r.user_id::uuid END)
            LEFT JOIN product_review_blocks b ON $1 AND b.user_id=u.id
            WHERE ($2='' OR r.store_id=$2)
              AND ($1 OR (s.owner_user_id=$3 AND s.owner_type='dropshipper' AND r.verified_at IS NOT NULL AND r.status<>'deleted'))
              AND ($4 IN ('','all') OR r.status=$4 OR ($4='blocked' AND b.user_id IS NOT NULL)
                   OR ($4='reported' AND EXISTS (SELECT 1 FROM product_review_reports x WHERE x.review_id=r.id AND x.resolved_at IS NULL)))
            ORDER BY r.created_at DESC, r.id DESC LIMIT $5 OFFSET $6
        )
        SELECT page.*,
            CASE WHEN $1 THEN (SELECT COUNT(*) FROM product_review_reports x WHERE x.review_id=page.id AND x.resolved_at IS NULL) ELSE 0 END,
            CASE WHEN $1 THEN (SELECT COALESCE(json_agg(reason),'[]') FROM (
                SELECT reason FROM product_review_reports x WHERE x.review_id=page.id AND x.resolved_at IS NULL
                ORDER BY x.created_at DESC LIMIT 10
            ) latest) ELSE '[]'::json END
        FROM page ORDER BY page.created_at DESC, page.id DESC`, admin, storeID, actor, filter, limit+1, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	items := []reviewQueueItem{}
	for rows.Next() {
		var item reviewQueueItem
		var reasons []byte
		if err := rows.Scan(&item.ID, &item.ProductID, &item.ProductTitle, &item.StoreID, &item.StoreName,
			&item.DisplayName, &item.Rating, &item.Body, &item.Status, &item.Reason, &item.Verified, &item.CreatedAt,
			&item.CanBlock, &item.Blocked, &item.BlockReason, &item.ReportCount, &reasons); err != nil {
			writeInternalError(w, err)
			return
		}
		item.DisplayName = publicReviewName(item.DisplayName)
		if admin {
			if err := json.Unmarshal(reasons, &item.ReportReasons); err != nil {
				writeInternalError(w, err)
				return
			}
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	hasMore := len(items) > limit
	if hasMore {
		items = items[:limit]
	}
	t01WriteJSON(w, http.StatusOK, map[string]any{"reviews": items, "hasMore": hasMore})
}

func reviewTransitionAllowed(previous, next string, admin bool) bool {
	if previous == "deleted" || previous == next {
		return false
	}
	switch next {
	case "published":
		return previous == "pending" || (admin && (previous == "hidden" || previous == "rejected"))
	case "rejected":
		return previous == "pending"
	case "hidden", "dismissed":
		return admin && previous == "published"
	case "deleted":
		return admin
	}
	return false
}

func recordReviewDecision(ctx context.Context, tx *sql.Tx, id, actor, role, action, reason string) error {
	_, err := tx.ExecContext(ctx, `INSERT INTO product_review_decisions (review_id, actor_id, actor_role, action, reason)
        VALUES ($1,$2,$3,$4,$5)`, id, actor, role, action, reason)
	return err
}

// Lock the product before recomputing its legacy public rating. A later
// concurrent moderation then sees the earlier commit in its next statement.
func refreshReviewRating(ctx context.Context, tx *sql.Tx, productID string) error {
	var id string
	if err := tx.QueryRowContext(ctx, `SELECT id FROM products WHERE id=$1 FOR UPDATE`, productID).Scan(&id); err != nil {
		return err
	}
	_, err := tx.ExecContext(ctx, `UPDATE products SET (rating,reviews_count) = (
        SELECT COALESCE(AVG(rating),0), COUNT(*) FROM published_product_reviews
        WHERE product_id=$1) WHERE id=$1`, id)
	return err
}

func applyReviewDecision(ctx context.Context, tx *sql.Tx, id, productID, actor, role, previous, next, reason string) error {
	if next == "dismissed" || next == "hidden" || next == "deleted" {
		result, err := tx.ExecContext(ctx, `UPDATE product_review_reports SET resolved_by=$1, resolved_at=NOW(),
            resolution=$2 WHERE review_id=$3 AND resolved_at IS NULL`, actor, next, id)
		if err != nil {
			return err
		}
		count, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if next == "dismissed" && count == 0 {
			return sql.ErrNoRows
		}
	}
	if next != "dismissed" {
		if _, err := tx.ExecContext(ctx, `UPDATE product_reviews SET status=$1, moderation_reason=NULLIF($2,''),
            moderated_by=$3, moderated_at=NOW(), updated_at=NOW() WHERE id=$4`, next, reason, actor, id); err != nil {
			return err
		}
		if next == "published" || previous == "published" {
			if err := refreshReviewRating(ctx, tx, productID); err != nil {
				return err
			}
		}
	}
	return recordReviewDecision(ctx, tx, id, actor, role, next, reason)
}

func handleModerateReview(w http.ResponseWriter, r *http.Request, db *sql.DB, id string, admin bool) {
	if !t01MethodOnly(w, r, http.MethodPatch, http.MethodPut) || t01DBNil(w, db) {
		return
	}
	actor := reviewActor(w, r)
	if actor == "" {
		return
	}
	var req struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	}
	if !decodeReviewJSON(w, r, &req) {
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if req.Status != "published" && req.Status != "rejected" && (!admin || (req.Status != "hidden" && req.Status != "deleted" && req.Status != "dismissed")) {
		reviewError(w, http.StatusBadRequest, "عملیات انتخاب‌شده مجاز نیست.")
		return
	}
	if (req.Status == "rejected" || req.Reason != "") && !reviewTextValid(req.Reason, 4, 400) {
		reviewError(w, http.StatusBadRequest, "دلیل را در ۴ تا ۴۰۰ نویسه، بدون پیوند و اطلاعات تماس بنویسید.")
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	role := "admin"
	storeID := ""
	if !admin {
		role = "seller"
		storeID = strings.TrimSpace(r.URL.Query().Get("storeId"))
		if storeID == "" {
			reviewError(w, http.StatusBadRequest, "فروشگاه مشخص نشده است.")
			return
		}
		if err := tx.QueryRowContext(ctx, `SELECT id FROM stores WHERE id=$1 AND owner_user_id=$2 AND owner_type='dropshipper' AND status='active' FOR SHARE`, storeID, actor).Scan(&storeID); err != nil {
			reviewWriteError(w, err)
			return
		}
	}
	var previous, productID string
	var blocked, verified, retained bool
	err = tx.QueryRowContext(ctx, `SELECT r.status,r.product_id,
        EXISTS(SELECT 1 FROM product_review_blocks b WHERE b.user_id=r.customer_id OR b.user_id::text=r.user_id), r.verified_at IS NOT NULL,
        r.verified_at IS NULL OR verified_review_purchase_retained(r.order_id,r.order_item_id,r.product_id,r.customer_id,r.store_id)
        FROM product_reviews r WHERE r.id=$1 AND ($2 OR (r.store_id=$3 AND r.verified_at IS NOT NULL))
        FOR UPDATE OF r`, id, admin, storeID).Scan(&previous, &productID, &blocked, &verified, &retained)
	if err != nil {
		reviewWriteError(w, err)
		return
	}
	if !reviewTransitionAllowed(previous, req.Status, admin) {
		reviewError(w, http.StatusConflict, "وضعیت نظر تغییر کرده است. فهرست را به‌روز کنید.")
		return
	}
	if req.Status == "published" && (!retained || (!verified && (previous == "pending" || previous == "rejected"))) {
		reviewError(w, http.StatusConflict, "انتشار نظر بدون خرید تأییدشده ممکن نیست.")
		return
	}
	if req.Status == "published" && blocked {
		reviewError(w, http.StatusConflict, "انتشار نظر این حساب به دلیل محدودیت ثبت نظر ممکن نیست.")
		return
	}
	if err := applyReviewDecision(ctx, tx, id, productID, actor, role, previous, req.Status, req.Reason); err != nil {
		reviewWriteError(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		reviewWriteError(w, err)
		return
	}
	status := req.Status
	if status == "dismissed" {
		status = previous
	}
	t01WriteJSON(w, http.StatusOK, map[string]any{"success": true, "id": id, "status": status})
}
