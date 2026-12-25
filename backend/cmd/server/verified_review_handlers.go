package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/lib/pq"
)

func reviewError(w http.ResponseWriter, status int, message string) {
	t01WriteJSON(w, status, map[string]string{"error": message})
}

func reviewActor(w http.ResponseWriter, r *http.Request) string {
	w.Header().Set("Cache-Control", "private, no-store")
	id, err := uuid.Parse(t01ClaimsUserID(r))
	if err != nil {
		reviewError(w, http.StatusUnauthorized, "برای ادامه وارد حساب کاربری شوید.")
		return ""
	}
	return id.String()
}

func decodeReviewJSON(w http.ResponseWriter, r *http.Request, payload any) bool {
	decoder := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if decoder.Decode(payload) != nil || decoder.Decode(&struct{}{}) != io.EOF {
		reviewError(w, http.StatusBadRequest, "اطلاعات ارسالی معتبر نیست.")
		return false
	}
	return true
}

func reviewWriteError(w http.ResponseWriter, err error) {
	var pgErr *pq.Error
	switch {
	case errors.Is(err, sql.ErrNoRows):
		reviewError(w, http.StatusNotFound, "موردی با این مشخصات پیدا نشد.")
	case errors.As(err, &pgErr) && pgErr.Code == "23505":
		reviewError(w, http.StatusConflict, "این مورد را قبلاً ثبت کرده‌اید.")
	default:
		writeInternalError(w, err)
	}
}

func reviewPagination(r *http.Request) (limit, offset int) {
	limit, _ = strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ = strconv.Atoi(r.URL.Query().Get("offset"))
	if limit < 1 || limit > 50 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}
	return
}

type publicStoreReview struct {
	ID           string    `json:"id"`
	ProductID    string    `json:"productId"`
	ProductTitle string    `json:"productTitle"`
	DisplayName  string    `json:"displayName"`
	Rating       int       `json:"rating"`
	Body         string    `json:"body"`
	CreatedAt    time.Time `json:"createdAt"`
	Verified     bool      `json:"isVerifiedBuyer"`
}

// Only approved reviews of a specific store are eligible for its shopfront.
// Do not expose private account IDs, fulfilment references, or report details.
func handleStoreReviews(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	storeID := strings.TrimSpace(r.URL.Query().Get("storeId"))
	productID := strings.TrimSpace(r.URL.Query().Get("productId"))
	if storeID == "" {
		reviewError(w, http.StatusBadRequest, "فروشگاه مشخص نشده است.")
		return
	}
	limit, offset := reviewPagination(r)
	rows, err := db.QueryContext(r.Context(), `
        WITH published AS (
            SELECT r.id, r.rating, r.created_at
            FROM published_product_reviews r
            WHERE r.store_id=$1 AND r.verified_at IS NOT NULL AND ($2='' OR r.product_id=$2)
        ), summary AS (
            SELECT count(*) AS total, COALESCE(AVG(rating),0)::float8 AS average FROM published
        ), page AS (
            SELECT id FROM published ORDER BY created_at DESC, id DESC LIMIT $3 OFFSET $4
        )
        SELECT summary.total, summary.average, r.id, r.product_id, p.title, r.customer_display_name,
            r.rating, r.comment, r.created_at
        FROM summary LEFT JOIN page ON TRUE LEFT JOIN product_reviews r ON r.id=page.id
        LEFT JOIN products p ON p.id=r.product_id ORDER BY r.created_at DESC, r.id DESC`, storeID, productID, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	items := []publicStoreReview{}
	var total int
	var average float64
	for rows.Next() {
		var id, product, title, name, body sql.NullString
		var rating sql.NullInt64
		var created sql.NullTime
		if err := rows.Scan(&total, &average, &id, &product, &title, &name, &rating, &body, &created); err != nil {
			writeInternalError(w, err)
			return
		}
		if id.Valid {
			items = append(items, publicStoreReview{
				ID: id.String, ProductID: product.String, ProductTitle: title.String,
				DisplayName: publicReviewName(name.String), Rating: int(rating.Int64),
				Body: body.String, CreatedAt: created.Time, Verified: true,
			})
		}
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	t01WriteJSON(w, http.StatusOK, map[string]any{"items": items, "total": total, "rating": average})
}

type buyerReview struct {
	ID          string    `json:"id"`
	ProductID   string    `json:"productId"`
	StoreID     string    `json:"storeId"`
	OrderItemID string    `json:"orderItemId"`
	Rating      int       `json:"rating"`
	Comment     string    `json:"comment"`
	Status      string    `json:"status"`
	Reason      string    `json:"reason,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}

// Keep the historical { reviews: [...] } envelope. The store-specific view
// omits all pre-verification rows and never exposes private admin notes.
func listBuyerReviews(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) {
	storeID := strings.TrimSpace(r.URL.Query().Get("storeId"))
	rows, err := db.QueryContext(r.Context(), `
        SELECT id, product_id, COALESCE(store_id,''), COALESCE(order_item_id::text,''), rating,
            COALESCE(comment,''), status,
            CASE WHEN status='rejected' THEN COALESCE(moderation_reason,'') ELSE '' END, created_at
        FROM product_reviews WHERE user_id=$1 AND ($2='' OR store_id=$2)
        ORDER BY created_at DESC, id DESC`, userID, storeID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	items := []buyerReview{}
	for rows.Next() {
		var item buyerReview
		if err := rows.Scan(&item.ID, &item.ProductID, &item.StoreID, &item.OrderItemID, &item.Rating,
			&item.Comment, &item.Status, &item.Reason, &item.CreatedAt); err != nil {
			writeInternalError(w, err)
			return
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	reply := map[string]any{"reviews": items}
	if storeID != "" {
		// The order summary includes reversals of duplicate charges and the
		// customer may not have loaded every page of returns. Give the UI the
		// exact retained lines, rather than asking it to infer eligibility.
		var ids pq.StringArray
		err := db.QueryRowContext(r.Context(), `
			SELECT COALESCE(array_agg(i.id::text), ARRAY[]::text[])
			FROM orders o JOIN order_items i ON i.order_id=o.id
			WHERE o.store_id=$1 AND o.customer_user_id=$2 AND o.status='delivered_confirmed'
				AND o.payment_status='paid'
				AND NOT EXISTS (SELECT 1 FROM product_review_blocks WHERE user_id=$2)
				AND verified_review_purchase_retained(o.id,i.id,i.product_id,o.customer_user_id,o.store_id)`,
			storeID, userID).Scan(&ids)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		reply["eligibleOrderItemIds"] = ids
	}
	t01WriteJSON(w, http.StatusOK, reply)
}

// Serialize writes on the buyer row so concurrent submissions cannot race
// the rate limit, duplicate test, or a moderator blocking the same account.
func lockReviewAuthor(w http.ResponseWriter, r *http.Request, tx *sql.Tx, id string) (string, bool) {
	var name string
	if err := tx.QueryRowContext(r.Context(), `SELECT full_name FROM users WHERE id=$1 AND is_active FOR UPDATE`, id).Scan(&name); err != nil {
		reviewWriteError(w, err)
		return "", false
	}
	var blocked bool
	if err := tx.QueryRowContext(r.Context(), `SELECT EXISTS (SELECT 1 FROM product_review_blocks WHERE user_id=$1)`, id).Scan(&blocked); err != nil {
		writeInternalError(w, err)
		return "", false
	}
	if blocked {
		reviewError(w, http.StatusForbidden, "امکان ثبت نظر یا گزارش برای این حساب غیرفعال است.")
		return "", false
	}
	return publicReviewName(name), true
}

type submitReviewRequest struct {
	ProductID   string `json:"productId"`
	StoreID     string `json:"storeId"`
	OrderID     string `json:"orderId"`
	OrderItemID string `json:"orderItemId"`
	Rating      int    `json:"rating"`
	Comment     string `json:"comment"`
}

func submitBuyerReview(w http.ResponseWriter, r *http.Request, db *sql.DB, userID string) {
	var req submitReviewRequest
	if !decodeReviewJSON(w, r, &req) {
		return
	}
	itemID, err := uuid.Parse(req.OrderItemID)
	if err != nil || req.StoreID == "" || req.ProductID == "" || req.OrderID == "" || req.Rating < 1 || req.Rating > 5 {
		reviewError(w, http.StatusBadRequest, "مشخصات کالای سفارش و امتیاز ۱ تا ۵ الزامی است.")
		return
	}
	req.Comment = strings.TrimSpace(strings.ReplaceAll(req.Comment, "\r\n", "\n"))
	if !reviewTextValid(req.Comment, 5, 1000) {
		reviewError(w, http.StatusBadRequest, "نظر باید بین ۵ تا ۱۰۰۰ نویسه باشد. پیوند، کد، اطلاعات تماس و متن تکراری مجاز نیست.")
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	// Match the finance lock order. Re-read returns and completed refunds
	// after any in-flight order transaction has committed.
	var eligible bool
	err = tx.QueryRowContext(ctx, `
        SELECT TRUE FROM orders o JOIN order_items i ON i.order_id=o.id JOIN stores s ON s.id=o.store_id
        WHERE o.customer_user_id=$1 AND o.id=$2 AND o.store_id=$3 AND i.id=$4 AND i.product_id=$5
            AND o.status='delivered_confirmed' AND s.owner_user_id IS DISTINCT FROM o.customer_user_id
            AND s.status='active' FOR SHARE OF o, i, s`, userID, req.OrderID, req.StoreID, itemID, req.ProductID).Scan(&eligible)
	if errors.Is(err, sql.ErrNoRows) {
		reviewError(w, http.StatusForbidden, "فقط خریدار این کالا پس از تأیید تحویل سفارش می‌تواند نظر ثبت کند.")
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	name, ok := lockReviewAuthor(w, r, tx, userID)
	if !ok {
		return
	}
	if err := tx.QueryRowContext(ctx, `SELECT verified_review_purchase_retained($1,$2,$3,$4,$5)`,
		req.OrderID, itemID, req.ProductID, userID, req.StoreID).Scan(&eligible); err != nil {
		writeInternalError(w, err)
		return
	}
	if !eligible {
		reviewError(w, http.StatusForbidden, "ثبت نظر برای سفارش پرداخت‌نشده، کالای کاملاً مرجوع‌شده یا خرید با بازپرداخت کامل ممکن نیست.")
		return
	}
	hash := reviewFingerprint(req.Comment)
	var duplicate, limited bool
	err = tx.QueryRowContext(ctx, `
        SELECT EXISTS (SELECT 1 FROM product_reviews WHERE user_id=$1 AND store_id=$2 AND product_id=$3)
            OR COALESCE(bool_or(store_id=$2 AND comment_fingerprint=$4),FALSE),
            count(*) >= 20 OR count(*) FILTER(WHERE created_at > NOW() - interval '10 minutes') >= 5
        FROM product_reviews WHERE user_id=$1 AND created_at>NOW()-interval '24 hours'`,
		userID, req.StoreID, req.ProductID, hash).Scan(&duplicate, &limited)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if duplicate {
		reviewError(w, http.StatusConflict, "قبلاً برای این کالا نظر داده‌اید یا متن مشابهی فرستاده‌اید.")
		return
	}
	if limited {
		reviewError(w, http.StatusTooManyRequests, "تعداد نظرهای اخیر شما زیاد است. کمی بعد دوباره تلاش کنید.")
		return
	}
	id := "rev-" + uuid.NewString()
	var created time.Time
	err = tx.QueryRowContext(ctx, `
        INSERT INTO product_reviews (id, product_id, store_id, order_id, order_item_id, customer_id, user_id,
          customer_display_name, rating, comment, body, status, verified_at, comment_fingerprint)
        VALUES ($1,$2,$3,$4,$5,$6::uuid,$6::uuid::text,$7,$8,$9,$9,'pending',NOW(),$10) RETURNING created_at`,
		id, req.ProductID, req.StoreID, req.OrderID, itemID, userID, name, req.Rating, req.Comment, hash).Scan(&created)
	if err != nil {
		reviewWriteError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		reviewWriteError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusCreated, map[string]any{
		"success": true, "id": id, "review": buyerReview{
			ID: id, ProductID: req.ProductID, StoreID: req.StoreID, OrderItemID: itemID.String(),
			Rating: req.Rating, Comment: req.Comment, Status: "pending", CreatedAt: created,
		},
	})
}
