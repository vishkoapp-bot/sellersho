package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"

	"github.com/drup/platform/internal/pricing"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

// financeAdjustmentRecord is the durable audit row written together with the
// two ledger legs for an adjustment document. Keep this DTO deliberately
// independent from ledger_entries: the audit table is the authoritative list
// of documents and is not constrained by the report window used by the ledger
// endpoint.
type financeAdjustmentRecord struct {
	ID         string
	TargetKind string
	TargetID   string
	Direction  string
	Amount     int64
	Reason     string
	Operator   string
	CreatedAt  time.Time
}

func financeAdjustmentPageResponse(items []financeAdjustmentRecord, hasMore bool, limit int) map[string]interface{} {
	rows := make([]map[string]interface{}, 0, len(items))
	for _, item := range items {
		rows = append(rows, map[string]interface{}{
			"id":         item.ID,
			"targetKind": item.TargetKind,
			"targetId":   item.TargetID,
			"direction":  item.Direction,
			"amount":     item.Amount,
			"reason":     item.Reason,
			"operator":   item.Operator,
			"createdAt":  item.CreatedAt.UTC().Format(time.RFC3339),
		})
	}
	return map[string]interface{}{
		"success":     true,
		"adjustments": rows,
		"hasMore":     hasMore,
		"limit":       limit,
	}
}

// Fix69 (W-ROUTES) R5: POST /finance/adjustments.
//
// Live evidence (live bundles, /opt/drup/dist/assets, read-only):
//   AdminDashboardView-MERGED.js:
//     createAdjustment: POST /finance/adjustments, body passed
//     through verbatim from the adjustments tab form:
//       {targetKind, targetId, direction, amount, reason}
//     and the client reads X.docId from the response.
//   The same tab's form state proves the value domains:
//     targetKind "supplier" (default) or "seller"; the seller list
//     is the stores list and the supplier list comes from
//     /admin/suppliers/list, so targetId is a supplier id or a
//     store id; targetId is validated client-side against
//     /^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$/; direction "debit"
//     (default, "بدهکار کردن (کاهش مانده)") or "credit"
//     ("بستانکار کردن (افزایش مانده)"); amount is a positive
//     integer; reason is required ("علت و سند عطف حسابداری").
//   The tab lists adjustments by reading GET /finance/ledger and
//     grouping entries whose reason starts with "سند تعدیل" by
//     relatedOrderOrDispute, taking the entry whose targetAccount
//     starts with "store_payable:" or "supplier_payable:" as the
//     document row, and its toast calls the document "سند دوبل،
//     غیرقابل ویرایش" (double-entry, immutable).
// Implementation therefore writes TWO ledger_entries sharing one
// docId as related_order_or_dispute, both with reason
// "سند تعدیل " + reason: the payable leg (target_account
// supplier_payable:<id> / store_payable:<id>, type = direction)
// and a platform counterpart leg (type = opposite direction).
// The counterpart account name ("platform") is a candidate-local
// choice, NOT proven live, and is flagged as such. W2 bundle check
// (AdminDashboardView-MERGED.js adjustments tab): the payable leg
// (store_payable:/supplier_payable:), the shared-docId grouping by
// relatedOrderOrDispute, the "سند تعدیل" reason prefix and the
// response docId field ARE live-proven; the counterpart leg's account
// and opposite-direction type are NOT (the live list collapses each
// document to its payable leg and never displays the counterpart). Ledger rows
// are append-only by migration 202610160003, which is what makes
// the document immutable. A finance_adjustments audit row is also
// written atomically with its durable request identity (migration 202611140004).
// GET is served by the same route through handleT01FinanceAdjustments and
// reads the durable audit rows directly. POST remains the only writer and
// still creates both immutable ledger legs atomically.

var wr69TargetIDRe = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{1,63}$`)

func wr69FinanceAdjustments(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	switch r.Method {
	case http.MethodGet:
		handleT01FinanceAdjustments(w, r, db)
	case http.MethodPost:
		wr69FinanceAdjustmentCreate(w, r, db)
	default:
		writeMethodNotAllowed(w)
	}
}

func wr69FinanceAdjustmentCreate(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	requestKey, ok := requireFinanceRequestKey(w, r)
	if !ok {
		return
	}
	var req struct {
		TargetKind string `json:"targetKind"`
		TargetID   string `json:"targetId"`
		Direction  string `json:"direction"`
		Amount     int64  `json:"amount"`
		Reason     string `json:"reason"`
	}
	if !t01DecodeJSON(w, r, &req) {
		return
	}
	if req.TargetKind != "supplier" && req.TargetKind != "seller" {
		http.Error(w, `{"error":"targetKind must be supplier or seller"}`, http.StatusBadRequest)
		return
	}
	targetID := strings.TrimSpace(req.TargetID)
	if !wr69TargetIDRe.MatchString(targetID) {
		http.Error(w, `{"error":"invalid targetId"}`, http.StatusBadRequest)
		return
	}
	if req.Direction != "debit" && req.Direction != "credit" {
		http.Error(w, `{"error":"direction must be debit or credit"}`, http.StatusBadRequest)
		return
	}
	if req.Amount <= 0 || req.Amount > pricing.MaxTransportMoney {
		http.Error(w, `{"error":"amount must be greater than 0"}`, http.StatusBadRequest)
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		http.Error(w, `{"error":"reason is required"}`, http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		sellerError(w, err)
		return
	}
	defer tx.Rollback()
	var accountLocks repository.TransactionLockSet
	if err := repository.LockAccountsTx(ctx, tx, &accountLocks, repository.FinancialAccount{Type: req.TargetKind, ID: targetID}); err != nil {
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"target not found"}`, http.StatusNotFound)
		} else {
			sellerError(w, err)
		}
		return
	}
	operator := wr69Operator(r)
	payload, _ := json.Marshal([]interface{}{req.TargetKind, targetID, req.Direction, req.Amount, reason, operator, "finance-adjustment-v1"})
	digest := sha256.Sum256(payload)
	fingerprint := hex.EncodeToString(digest[:])
	if requestKey != "" {
		var oldID, oldFingerprint string
		err := tx.QueryRowContext(ctx, `SELECT id,request_fingerprint FROM finance_adjustments WHERE target_kind=$1 AND target_id=$2 AND request_key=$3`, req.TargetKind, targetID, requestKey).Scan(&oldID, &oldFingerprint)
		if err == nil {
			if oldFingerprint != fingerprint {
				http.Error(w, `{"error":"idempotency payload conflict"}`, http.StatusConflict)
				return
			}
			t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "docId": oldID})
			return
		}
		if err != sql.ErrNoRows {
			sellerError(w, err)
			return
		}
	}
	docID := "ADJ-" + uuid.NewString()
	now := time.Now()
	payableAccount := "supplier_payable:" + targetID
	payableType := "supplier"
	if req.TargetKind == "seller" {
		payableAccount = "store_payable:" + targetID
		payableType = "seller"
	}
	counterDirection := "credit"
	if req.Direction == "credit" {
		counterDirection = "debit"
	}
	ledgerReason := "سند تعدیل " + reason
	if _, err := tx.ExecContext(ctx, `INSERT INTO finance_adjustments(id,target_kind,target_id,direction,amount,reason,operator,request_key,request_fingerprint) VALUES($1,$2,$3,$4,$5,$6,$7,NULLIF($8,''),$9)`, docID, req.TargetKind, targetID, req.Direction, req.Amount, reason, operator, requestKey, fingerprint); err != nil {
		sellerError(w, err)
		return
	}
	legs := []struct{ account, typ, dir string }{
		{payableAccount, payableType, req.Direction},
		{"platform", "platform", counterDirection},
	}
	for _, leg := range legs {
		if _, err := tx.ExecContext(ctx, `INSERT INTO ledger_entries (id, date, target_account, target_type, type, amount, reason, operator, related_order_or_dispute)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, "ADJ-LED-"+uuid.NewString(), now, leg.account, leg.typ, leg.dir, req.Amount, ledgerReason, operator, docID); err != nil {
			sellerError(w, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		sellerError(w, err)
		return
	}
	// P0-9 (best-effort): finance adjustment - the adjusted supplier /
	// seller (amount, reason, docId). A notify failure never fails the
	// adjustment, which already committed.
	repository.NotifyFinanceAdjustment(ctx, db, req.TargetKind, targetID, req.Direction, req.Amount, reason, docID)
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "docId": docID})
}
