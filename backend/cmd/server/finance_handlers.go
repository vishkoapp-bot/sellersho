package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func handleGetFilteredLedger(w http.ResponseWriter, r *http.Request, ctx context.Context, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	// PERF-02 Step 6: the ledger is windowed (default 31 days, max 366)
	// and cursor-paged (default 50, max 100). The old dateless full-table
	// scan is gone.
	dateFrom, dateTo, werr := defaultReportWindowBounds(r.URL.Query().Get("dateFrom"), r.URL.Query().Get("dateTo"))
	if werr != nil {
		http.Error(w, `{"error":"Invalid date range: expected YYYY-MM-DD dates within 366 days"}`, http.StatusBadRequest)
		return
	}
	opts, perr := parseListPage(r)
	if perr != nil {
		http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
		return
	}
	page, err := finRepo.GetLedgerFilteredPage(ctx, dateFrom, dateTo, opts)
	if err != nil {
		if isInvalidCursorError(err) {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		if isReportWindowError(err) {
			http.Error(w, `{"error":"Invalid date range: expected YYYY-MM-DD dates within 366 days"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	entries := page.Items
	if entries == nil {
		entries = []domain.LedgerEntry{}
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"entries": entries, "nextCursor": page.NextCursor, "hasMore": page.HasMore, "limit": page.Limit, "dateFrom": dateFrom, "dateTo": dateTo})
}

func handleGetStoreBalance(w http.ResponseWriter, r *http.Request, ctx context.Context, storeID string, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	balance, err := finRepo.GetStoreBalance(ctx, storeID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(balance)
}

func handleGetStoreStatement(w http.ResponseWriter, r *http.Request, ctx context.Context, storeID string, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	// Statement months are Asia/Tehran calendar months (FIN-009 Q-02:
	// TEHRAN, owner decision Nov 19 — supersedes the FIN-001 UTC
	// month): the month parameter is parsed as Tehran by the
	// repository, and the default (no month given) is the current
	// Tehran month — never UTC and never server-local time (FIN-009
	// D-04).
	month := r.URL.Query().Get("month")
	if month == "" {
		month = defaultStatementMonth(time.Now())
	}
	// Paging (FIN-009 D-03): ?limit= caps one page (default 50, max
	// 200); ?cursor= is the NextCursor of the previous page.
	limit := 0
	if raw := r.URL.Query().Get("limit"); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 0 {
			http.Error(w, `{"error":"limit must be a non-negative integer"}`, http.StatusBadRequest)
			return
		}
		limit = n
	}
	stmt, err := finRepo.GetStoreStatementPage(ctx, storeID, month, repository.StatementPageOptions{Limit: limit, Cursor: r.URL.Query().Get("cursor")})
	if err != nil {
		if strings.Contains(err.Error(), "invalid month") {
			http.Error(w, `{"error":"month must be YYYY-MM"}`, http.StatusBadRequest)
			return
		}
		if strings.Contains(err.Error(), "invalid statement cursor") {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		if errors.Is(err, repository.ErrFinancePrincipalUnresolved) {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "بخشی از حساب نیازمند بررسی تیم مالی است."})
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(stmt)
}

// statementTehranLoc is the Asia/Tehran location for statement
// months (FIN-009 Q-02: TEHRAN, owner decision Nov 19). Loaded once
// at startup with time.LoadLocation — the same mechanism as the
// storage-fee precedent (storage_fee_repo.go loadTehranLocation) —
// but a load failure is a fail-fast startup panic, never a silent
// fallback to UTC: a Tehran month computed in UTC would silently move
// the 00:00–03:29 Tehran window on the 1st into the previous month.
// The load cannot fail in practice: time/tzdata is embedded in the
// binary (imported by internal/repository) and the system zoneinfo
// database also carries Asia/Tehran (verified in the test
// environment).
var statementTehranLoc = mustLoadStatementTehranLocation()

func mustLoadStatementTehranLocation() *time.Location {
	loc, err := time.LoadLocation("Asia/Tehran")
	if err != nil {
		panic("statement month timezone Asia/Tehran unavailable: " + err.Error())
	}
	return loc
}

// defaultStatementMonth derives the default statement month from an
// instant. Asia/Tehran, per the FIN-009 Q-02 owner decision (Nov 19):
// time.ParseInLocation("2006-01", ..., Asia/Tehran) in the repository
// defines the month window, so the default must be Tehran too —
// deriving it from UTC silently omits events in the 00:00–03:29
// Tehran window on the 1st (FIN-009 D-04).
func defaultStatementMonth(now time.Time) string {
	return now.In(statementTehranLoc).Format("2006-01")
}

func handleGetPendingSettlements(w http.ResponseWriter, r *http.Request, ctx context.Context, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	opts, perr := parseListPage(r)
	if perr != nil {
		http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
		return
	}
	page, err := finRepo.GetPendingSettlementsPage(ctx, opts)
	if err != nil {
		if isInvalidCursorError(err) {
			http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	list := page.Items
	if list == nil {
		list = []repository.SettlementRequest{}
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":     true,
		"settlements": list,
		"nextCursor":  page.NextCursor,
		"hasMore":     page.HasMore,
		"limit":       page.Limit,
	})
}

func handleGetSettlementDetails(w http.ResponseWriter, r *http.Request, ctx context.Context, id string, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	settlement, err := finRepo.GetSettlementDetails(ctx, id)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if settlement == nil {
		http.Error(w, `{"error":"Settlement not found"}`, http.StatusNotFound)
		return
	}
	json.NewEncoder(w).Encode(settlement)
}

func handleReviewSettlement(w http.ResponseWriter, r *http.Request, ctx context.Context, id, status string, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
		t01WriteJSON(w, 400, map[string]string{"error": "اطلاعات تصمیم معتبر نیست."})
		return
	}
	req.Reason = strings.TrimSpace(req.Reason)
	if status == "approved" {
		req.Reason = ""
	}
	operator := "کارشناس مالی"
	if claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims); ok && claims != nil {
		operator = claims.FullName
	}
	if err := finRepo.ReviewSettlement(ctx, id, status, req.Reason, operator); err != nil {
		if writeFinanceBusy(w, err) {
			return
		}
		if strings.Contains(err.Error(), "already reviewed") {
			http.Error(w, `{"error":"Settlement is already reviewed"}`, http.StatusConflict)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   true,
		"requestId": id,
		"status":    status,
		"reason":    req.Reason,
	})
}

// handleConfirmManualTransfer implements POST
// /api/v1/finance/settlements/<id>/transfer-confirmed (D32). The body
// carries {"transferReference": "..."}. Only an "approved" payout can be
// confirmed; the ledger debit is written by ConfirmManualTransfer.
func handleConfirmManualTransfer(w http.ResponseWriter, r *http.Request, ctx context.Context, id string, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	var req struct {
		TransferReference string `json:"transferReference"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)
	if req.TransferReference == "" {
		http.Error(w, `{"error":"transferReference required"}`, http.StatusBadRequest)
		return
	}
	operator := "کارشناس مالی"
	if claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims); ok && claims != nil {
		operator = claims.FullName
	}
	if err := finRepo.ConfirmManualTransfer(ctx, id, req.TransferReference, operator); err != nil {
		if writeFinanceBusy(w, err) {
			return
		}
		if strings.Contains(err.Error(), "not approved") {
			http.Error(w, `{"error":"Payout is not approved"}`, http.StatusConflict)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":           true,
		"requestId":         id,
		"status":            "transfer_confirmed",
		"transferReference": req.TransferReference,
	})
}

func handleCreateManualDispute(w http.ResponseWriter, r *http.Request, ctx context.Context, finRepo *repository.FinanceRepository) {
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	var req struct {
		OrderID      string `json:"orderId"`
		OrderNumber  string `json:"orderNumber"`
		Type         string `json:"type"`
		Amount       int64  `json:"amount"`
		Reason       string `json:"reason"`
		StoreID      string `json:"storeId"`
		CustomerName string `json:"customerName"`
		ProductTitle string `json:"productTitle"`
		SupplierName string `json:"supplierName"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid payload"}`, http.StatusBadRequest)
		return
	}
	// Fix69 A5: no placeholders. The old handler hardcoded
	// StoreID="store-bibi" (no such store exists in either DB),
	// CustomerName="مشتری فروشگاه", ProductTitle="کالای مورد اختلاف",
	// forced Type="delivery_undelivered" discarding the request's type,
	// and flipped the order to delivery_disputed even when the order
	// lookup missed. Now the order is mandatory and is resolved by
	// CreateDispute (store/customer/product fall back to the resolved
	// order); a missing order fails closed there and is mapped to 400.
	if req.OrderID == "" && req.OrderNumber == "" {
		http.Error(w, `{"error":"orderId or orderNumber is required"}`, http.StatusBadRequest)
		return
	}
	if req.Type == "" {
		req.Type = "delivery_undelivered"
	}
	if req.Type != "return_7day" && req.Type != "delivery_undelivered" {
		http.Error(w, `{"error":"Dispute type must be return_7day or delivery_undelivered"}`, http.StatusBadRequest)
		return
	}
	if req.Amount < 0 {
		http.Error(w, `{"error":"amount must not be negative"}`, http.StatusBadRequest)
		return
	}

	dispID := "DISP-" + uuid.NewString()
	d := domain.Dispute{
		ID:           dispID,
		OrderID:      req.OrderID,
		OrderNumber:  req.OrderNumber,
		Type:         req.Type,
		CustomerName: req.CustomerName,
		ProductTitle: req.ProductTitle,
		ClaimAmount:  req.Amount,
		Reason:       req.Reason,
		StoreID:      req.StoreID,
		SupplierName: req.SupplierName,
		Status:       "pending",
		CreatedAt:    time.Now(),
	}
	if err := finRepo.CreateDispute(ctx, d); err != nil {
		msg := err.Error()
		if strings.Contains(msg, "order not found") || strings.Contains(msg, "order reference") || strings.Contains(msg, "store mismatch") || strings.Contains(msg, "product title") {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, msg), http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   true,
		"disputeId": dispID,
	})
}

func handleGetRevenueReport(w http.ResponseWriter, r *http.Request, ctx context.Context, finRepo *repository.FinanceRepository) {
	if !t01MethodOnly(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	if finRepo == nil {
		http.Error(w, `{"error":"Database not initialized"}`, http.StatusInternalServerError)
		return
	}
	period := r.URL.Query().Get("period")
	if period == "" {
		// No period given: the current calendar quarter. The old
		// hard-coded "2026-Q1" default is retired with the all-time
		// computation it accompanied.
		now := time.Now()
		period = fmt.Sprintf("%d-Q%d", now.Year(), (int(now.Month())-1)/3+1)
	}
	rep, err := finRepo.GetRevenueReport(ctx, period)
	if err != nil {
		if strings.Contains(err.Error(), "invalid period") {
			http.Error(w, `{"error":"period must be YYYY-Qn or YYYY-MM"}`, http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(rep)
}
