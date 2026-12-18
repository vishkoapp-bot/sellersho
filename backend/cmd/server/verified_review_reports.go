package main

import (
	"context"
	"database/sql"
	"net/http"
	"strings"
)

func handleReviewReport(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	actor := reviewActor(w, r)
	if actor == "" {
		return
	}
	var req struct {
		StoreID string `json:"storeId"`
		Reason  string `json:"reason"`
	}
	if !decodeReviewJSON(w, r, &req) {
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if req.StoreID == "" || !reviewTextValid(req.Reason, 4, 400) {
		reviewError(w, http.StatusBadRequest, "فروشگاه و دلیل گزارش در ۴ تا ۴۰۰ نویسه الزامی است.")
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	if _, ok := lockReviewAuthor(w, r, tx, actor); !ok {
		return
	}
	var limited bool
	if err := tx.QueryRowContext(ctx, `SELECT count(*)>=10 FROM product_review_reports
        WHERE reporter_id=$1 AND created_at>NOW()-interval '1 hour'`, actor).Scan(&limited); err != nil {
		writeInternalError(w, err)
		return
	}
	if limited {
		reviewError(w, http.StatusTooManyRequests, "تعداد گزارش‌های اخیر شما زیاد است. کمی بعد دوباره تلاش کنید.")
		return
	}
	// Serialize a report with hiding, deleting or dismissing existing reports.
	var reviewID string
	if err := tx.QueryRowContext(ctx, `SELECT r.id FROM product_reviews r JOIN published_product_reviews v ON v.id=r.id
        WHERE r.id=$1 AND r.store_id=$2 AND r.status='published' AND r.verified_at IS NOT NULL
          AND r.customer_id<>$3 FOR UPDATE OF r`, id, req.StoreID, actor).Scan(&reviewID); err != nil {
		reviewWriteError(w, err)
		return
	}
	if _, err := tx.ExecContext(ctx, `INSERT INTO product_review_reports (review_id,reporter_id,reason)
        VALUES ($1,$2,$3)`, reviewID, actor, req.Reason); err != nil {
		reviewWriteError(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		reviewWriteError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusCreated, map[string]bool{"success": true})
}

// Blocked authors' published posts remain hidden after a later unblock.
// Lock affected rows in a deterministic order, resolve outstanding reports,
// record each decision and refresh any affected aggregate in this transaction.
func hideBlockedReviews(ctx context.Context, tx *sql.Tx, author, actor, reason string) error {
	rows, err := tx.QueryContext(ctx, `SELECT id,product_id FROM product_reviews
		WHERE (user_id=$1::uuid::text OR customer_id=$1::uuid) AND status='published'
		ORDER BY product_id,id FOR UPDATE`, author)
	if err != nil {
		return err
	}
	type post struct{ id, product string }
	var posts []post
	for rows.Next() {
		var p post
		if err := rows.Scan(&p.id, &p.product); err != nil {
			rows.Close()
			return err
		}
		posts = append(posts, p)
	}
	if err := rows.Close(); err != nil {
		return err
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, p := range posts {
		if err := applyReviewDecision(ctx, tx, p.id, p.product, actor, "admin", "published", "hidden", reason); err != nil {
			return err
		}
	}
	return nil
}

func handleReviewBlock(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodPatch) || t01DBNil(w, db) {
		return
	}
	actor := reviewActor(w, r)
	if actor == "" {
		return
	}
	var req struct {
		ReviewID string `json:"reviewId"`
		Blocked  *bool  `json:"blocked"`
		Reason   string `json:"reason"`
	}
	if !decodeReviewJSON(w, r, &req) {
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if req.ReviewID == "" || req.Blocked == nil || ((*req.Blocked || req.Reason != "") && !reviewTextValid(req.Reason, 4, 400)) {
		reviewError(w, http.StatusBadRequest, "برای محدود کردن نویسنده، دلیل را در ۴ تا ۴۰۰ نویسه بنویسید.")
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	// Resolve the author from an actual review, never a client-supplied user id.
	var author string
	if err := tx.QueryRowContext(ctx, `SELECT u.id FROM product_reviews r
        JOIN users u ON u.id=COALESCE(r.customer_id, CASE WHEN r.user_id ~* '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' THEN r.user_id::uuid END)
        WHERE r.id=$1 FOR UPDATE OF u`, req.ReviewID).Scan(&author); err != nil {
		reviewWriteError(w, err)
		return
	}
	action := "blocked"
	if *req.Blocked {
		_, err = tx.ExecContext(ctx, `INSERT INTO product_review_blocks (user_id,blocked_by,reason)
            VALUES ($1,$2,$3)`, author, actor, req.Reason)
		if err == nil {
			err = hideBlockedReviews(ctx, tx, author, actor, req.Reason)
		}
	} else {
		action = "unblocked"
		err = tx.QueryRowContext(ctx, `DELETE FROM product_review_blocks WHERE user_id=$1 RETURNING user_id`, author).Scan(&author)
	}
	if err != nil {
		reviewWriteError(w, err)
		return
	}
	if err := recordReviewDecision(ctx, tx, req.ReviewID, actor, "admin", action, req.Reason); err != nil {
		writeInternalError(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		reviewWriteError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]bool{"success": true, "blocked": *req.Blocked})
}
