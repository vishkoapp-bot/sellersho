package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/bank"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
)

func writeFinanceBusy(w http.ResponseWriter, err error) bool {
	var state interface{ SQLState() string }
	if errors.Is(err, context.DeadlineExceeded) || errors.Is(err, context.Canceled) || (errors.As(err, &state) && (state.SQLState() == "40001" || state.SQLState() == "40P01" || state.SQLState() == "55P03")) {
		w.Header().Set("Retry-After", "1")
		http.Error(w, `{"error":"Financial account is busy; retry with the same Idempotency-Key"}`, http.StatusServiceUnavailable)
		return true
	}
	return false
}

func requireFinanceRequestKey(w http.ResponseWriter, r *http.Request) (string, bool) {
	key := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	if key == "" || len(key) > 128 {
		http.Error(w, `{"error":"Idempotency-Key is required and must be at most 128 bytes"}`, http.StatusBadRequest)
		return "", false
	}
	return key, true
}

func sellerError(w http.ResponseWriter, err error) {
	if writeFinanceBusy(w, err) {
		return
	}
	switch {
	case errors.Is(err, repository.ErrFinancePrincipalUnresolved):
		http.Error(w, `{"error":"Immutable financial principal requires reconciliation"}`, http.StatusConflict)
	case errors.Is(err, repository.ErrFinanceAccountChanged):
		http.Error(w, `{"error":"Financial account changed; retry with the same Idempotency-Key"}`, http.StatusConflict)
	case errors.Is(err, repository.ErrFinanceCommandConflict):
		http.Error(w, `{"error":"Financial request payload conflict"}`, http.StatusConflict)
	case errors.Is(err, repository.ErrStoreForbidden):
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
	case errors.Is(err, repository.ErrStoreChangePending):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "store_change_pending", "error": "درخواست قبلی هنوز در انتظار بررسی است."})
	case errors.Is(err, repository.ErrDiscountTargetUnavailable):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "discount_target_unavailable", "error": "این کمپین به یک کالای قابل خرید در ویترین نیاز دارد."})
	case errors.Is(err, repository.ErrDiscountTargetLocked):
		t01WriteJSON(w, http.StatusForbidden, map[string]string{"code": "discount_margin_locked", "error": "حاشیه سود این دامنه توسط مدیر قفل شده است."})
	case errors.Is(err, repository.ErrContractUnavailable):
		writeContractUnavailable(w)
	case errors.Is(err, repository.ErrSellerContractVersionChanged):
		t01WriteJSON(w, http.StatusConflict, map[string]string{
			"code": "contract_version_changed", "error": "نسخهٔ قرارداد تغییر کرده است. متن جدید را بخوانید و دوباره تأیید کنید.",
		})
	case errors.Is(err, sql.ErrNoRows):
		http.NotFound(w, nil)
	case errors.Is(err, repository.ErrStoreInsufficientBalance):
		// Wallet-funded purchase (subscription/SMS credit) the store
		// cannot afford yet — say so in Persian instead of the generic
		// English "Invalid input" this used to collapse into.
		http.Error(w, `{"error":"موجودی کیف پول فروشگاه برای این خرید کافی نیست."}`, http.StatusBadRequest)
	case errors.Is(err, repository.ErrSMSServiceUnavailable):
		http.Error(w, `{"error":"بسته‌های پیامک در حال حاضر قابل خرید نیستند؛ مسیر ارسال پیامک هنوز فعال نشده است."}`, http.StatusBadRequest)
	case errors.Is(err, repository.ErrUnknownSellerService):
		http.Error(w, `{"error":"این اشتراک یا خدمت در حال حاضر قابل خرید نیست."}`, http.StatusBadRequest)
	case errors.Is(err, repository.ErrPlanProducts):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "product_limit", "error": "سقف مجموع کالاهای حساب تکمیل است. کالایی را حذف کنید یا اشتراک را ارتقا دهید."})
	case errors.Is(err, repository.ErrPlanNiches):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "niche_limit", "error": "تعداد نیچ‌های انتخابی از سقف اشتراک بیشتر است."})
	case errors.Is(err, repository.ErrPlanExpired):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "plan_expired", "error": "برای افزودن مورد جدید، اشتراک خود را تمدید کنید."})
	case errors.Is(err, repository.ErrPlanDowngrade):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "downgrade", "error": "فقط تمدید اشتراک فعلی یا ارتقا به اشتراک بالاتر امکان‌پذیر است."})
	case errors.Is(err, repository.ErrPlanChanged):
		t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "quote_changed", "error": "شرایط اشتراک تغییر کرده است. مبلغ را دوباره بررسی و تأیید کنید."})
	case errors.Is(err, repository.ErrStoreInput):
		http.Error(w, `{"error":"Invalid input"}`, http.StatusBadRequest)
	default:
		writeInternalError(w, err)
	}
}

func handleSellerStore(w http.ResponseWriter, r *http.Request, repo *repository.StoreRepository, fin *repository.FinanceRepository, slug, action, idOverride string) {
	w.Header().Set("Content-Type", "application/json")
	claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	store, err := repo.OwnedStore(r.Context(), claims.UserID, slug)
	if err != nil {
		sellerError(w, err)
		return
	}
	switch action {
	case "statement":
		if r.Method != http.MethodGet {
			writeMethodNotAllowed(w)
			return
		}
		handleGetStoreStatement(w, r, r.Context(), store.ID, fin)
		return
	case "services":
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		requestKey, ok := requireFinanceRequestKey(w, r)
		if !ok {
			return
		}
		var payload struct {
			Service string                      `json:"service"`
			Quote   *repository.SellerPlanQuote `json:"quote"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&payload) != nil {
			http.Error(w, `{"error":"اطلاعات ارسالی نامعتبر است."}`, http.StatusBadRequest)
			return
		}
		acknowledgment, purchaseErr := fin.PurchaseQuotedSellerPlan(r.Context(), claims.UserID, store.ID, payload.Service, payload.Quote, requestKey)
		if purchaseErr != nil {
			sellerError(w, purchaseErr)
			return
		}
		json.NewEncoder(w).Encode(acknowledgment)
		return
	case "settings":
		if r.Method != http.MethodPut {
			writeMethodNotAllowed(w)
			return
		}
		var config map[string]interface{}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 65536)).Decode(&config) != nil {
			http.Error(w, `{"error":"Invalid settings"}`, 400)
			return
		}
		err = repo.SaveStoreSettings(r.Context(), claims.UserID, slug, config)
	case "products":
		if r.Method != http.MethodPut {
			writeMethodNotAllowed(w)
			return
		}
		var payload struct {
			ProductIDs          []string            `json:"productIds"`
			RequireAvailableIDs []string            `json:"requireAvailableIds,omitempty"`
			SelectedVariantIDs  map[string][]string `json:"selectedVariantIds,omitempty"`
		}
		if decodeMoneyJSON(r.Body, &payload) != nil || payload.ProductIDs == nil {
			http.Error(w, `{"error":"Product IDs required"}`, 400)
			return
		}
		err = repo.SaveStoreProductsWithVariants(r.Context(), claims.UserID, slug, payload.ProductIDs, payload.SelectedVariantIDs, payload.RequireAvailableIDs...)
	case "report":
		if r.Method != http.MethodGet {
			writeMethodNotAllowed(w)
			return
		}
		// PERF-02 Step 6: the seller report is windowed (default 31 days,
		// max 366). The SQL is unchanged — the Step-0 (order_id) index
		// collapsed it from ~21 s to ~22 ms — only the window is bounded.
		start, end, werr := defaultReportWindowBounds(r.URL.Query().Get("start"), r.URL.Query().Get("end"))
		if werr != nil {
			http.Error(w, `{"error":"Invalid date range"}`, 400)
			return
		}
		report, err := repo.SellerReport(r.Context(), claims.UserID, slug, start, end)
		if err != nil {
			sellerError(w, err)
			return
		}
		json.NewEncoder(w).Encode(report)
		return
	case "balance":
		if r.Method != http.MethodGet {
			writeMethodNotAllowed(w)
			return
		}
		balance, err := fin.GetStoreBalance(r.Context(), store.ID)
		if err != nil {
			sellerError(w, err)
			return
		}
		json.NewEncoder(w).Encode(balance)
		return
	case "payouts":
		if r.Method == http.MethodGet {
			opts, perr := parseListPage(r)
			if perr != nil {
				http.Error(w, `{"error":"Invalid limit"}`, http.StatusBadRequest)
				return
			}
			page, err := fin.GetStorePayoutsPage(r.Context(), claims.UserID, store.ID, opts)
			if err != nil {
				if isInvalidCursorError(err) {
					http.Error(w, `{"error":"cursor is invalid"}`, http.StatusBadRequest)
					return
				}
				sellerError(w, err)
				return
			}
			items := page.Items
			if items == nil {
				items = []repository.SettlementRequest{}
			}
			json.NewEncoder(w).Encode(map[string]interface{}{"payouts": items, "nextCursor": page.NextCursor, "hasMore": page.HasMore, "limit": page.Limit})
			return
		}
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		requestKey, ok := requireFinanceRequestKey(w, r)
		if !ok {
			return
		}
		var payload struct {
			Amount int64  `json:"amount"`
			Shaba  string `json:"shaba"`
		}
		if decodeMoneyJSON(r.Body, &payload) != nil || payload.Amount <= 0 {
			http.Error(w, `{"error":"Invalid payout"}`, 400)
			return
		}
		check := bank.VerifySheba(payload.Shaba)
		if !check.IsValid {
			http.Error(w, `{"error":"Invalid IBAN"}`, 400)
			return
		}
		item, err := fin.RequestOwnedStorePayout(r.Context(), claims.UserID, store.ID, strings.ToUpper(strings.TrimSpace(payload.Shaba)), check.BankName, payload.Amount, requestKey)
		if err != nil {
			sellerError(w, err)
			return
		}
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(item)
		return
	case "wallet":
		if r.Method != http.MethodGet {
			writeMethodNotAllowed(w)
			return
		}
		breakdown, err := fin.GetWalletBreakdown(r.Context(), store.ID)
		if err != nil {
			sellerError(w, err)
			return
		}
		json.NewEncoder(w).Encode(breakdown)
		return
	case "early-withdrawals":
		if r.Method == http.MethodGet {
			items, err := fin.ListEarlyWithdrawals(r.Context(), store.ID)
			if err != nil {
				sellerError(w, err)
				return
			}
			json.NewEncoder(w).Encode(items)
			return
		}
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		requestKey, ok := requireFinanceRequestKey(w, r)
		if !ok {
			return
		}
		var payload struct {
			Amount int64  `json:"amount"`
			Shaba  string `json:"shaba"`
		}
		if decodeMoneyJSON(r.Body, &payload) != nil || payload.Amount <= 0 {
			http.Error(w, `{"error":"Invalid early withdrawal"}`, 400)
			return
		}
		check := bank.VerifySheba(payload.Shaba)
		if !check.IsValid {
			http.Error(w, `{"error":"Invalid IBAN"}`, 400)
			return
		}
		item, err := fin.RequestEarlyWithdrawal(r.Context(), claims.UserID, store.ID, payload.Amount, strings.ToUpper(strings.TrimSpace(payload.Shaba)), check.BankName, requestKey)
		if err != nil {
			settlementSellerError(w, err)
			return
		}
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(item)
		return
	case "discount-codes":
		// Team Discounts (Phase 3): seller discount-code CRUD for the
		// owned store (GET/POST/PUT/DELETE on the collection). Campaign
		// CRUD lives in the live-parity Team 05 handler and is NOT
		// duplicated here. The toggle uses PUT on the collection with
		// {id, isActive} (old-branch shape), unlike the Team 05
		// campaign PATCH /:id shape, because handleSellerStore
		// receives no id path part. DELETE follows the same shape
		// ({id} in the body, G8) and is 0-use-only server-side:
		// DeleteDiscountCode returns 409 for a used code.
		if r.Method == http.MethodGet {
			items, err := repo.ListDiscountCodes(r.Context(), store.ID)
			if err != nil {
				sellerError(w, err)
				return
			}
			if items == nil {
				items = []repository.DiscountCode{}
			}
			json.NewEncoder(w).Encode(items)
			return
		}
		if r.Method == http.MethodPut {
			var payload struct {
				ID       string `json:"id"`
				IsActive bool   `json:"isActive"`
			}
			if decodeMoneyJSON(r.Body, &payload) != nil || payload.ID == "" {
				http.Error(w, `{"error":"Invalid request"}`, 400)
				return
			}
			if err := repo.SetDiscountCodeActive(r.Context(), store.ID, payload.ID, payload.IsActive); err != nil {
				sellerError(w, err)
				return
			}
			json.NewEncoder(w).Encode(map[string]interface{}{"success": true})
			return
		}
		if r.Method == http.MethodPatch && idOverride != "" {
			var payload struct {
				MaxUses        *int `json:"maxUses"`
				MaxUsesPerUser int  `json:"maxUsesPerUser"`
			}
			if decodeMoneyJSON(r.Body, &payload) != nil {
				http.Error(w, `{"error":"Invalid discount limits"}`, http.StatusBadRequest)
				return
			}
			if err := repo.SetDiscountCodeLimits(r.Context(), store.ID, idOverride, payload.MaxUses, payload.MaxUsesPerUser); err != nil {
				sellerError(w, err)
				return
			}
			json.NewEncoder(w).Encode(map[string]bool{"success": true})
			return
		}
		if r.Method == http.MethodDelete {
			id := idOverride
			if id == "" {
				var payload struct {
					ID string `json:"id"`
				}
				if decodeMoneyJSON(r.Body, &payload) != nil || payload.ID == "" {
					http.Error(w, `{"error":"Invalid request"}`, http.StatusBadRequest)
					return
				}
				id = payload.ID
			}
			if err := repo.DeleteDiscountCode(r.Context(), store.ID, id); err != nil {
				if errors.Is(err, repository.ErrDiscountCodeUsed) {
					http.Error(w, `{"error":"Discount code has been used and cannot be deleted"}`, http.StatusConflict)
					return
				}
				sellerError(w, err)
				return
			}
			json.NewEncoder(w).Encode(map[string]interface{}{"success": true})
			return
		}
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		var payload struct {
			Code           string    `json:"code"`
			Mode           string    `json:"mode"`
			Value          float64   `json:"value"`
			StartsAt       time.Time `json:"startsAt"`
			EndsAt         time.Time `json:"endsAt"`
			MaxUses        *int      `json:"maxUses"`
			MaxUsesPerUser *int      `json:"maxUsesPerUser"`
		}
		if decodeMoneyJSON(r.Body, &payload) != nil || payload.Code == "" {
			http.Error(w, `{"error":"Invalid code"}`, 400)
			return
		}
		maxUsesPerUser := 1
		if payload.MaxUsesPerUser != nil {
			maxUsesPerUser = *payload.MaxUsesPerUser
			if maxUsesPerUser <= 0 {
				sellerError(w, repository.ErrStoreInput)
				return
			}
		}
		item, err := repo.CreateDiscountCode(r.Context(), store.ID, repository.DiscountCode{Code: payload.Code, Mode: payload.Mode, Value: payload.Value, StartsAt: payload.StartsAt, EndsAt: payload.EndsAt, MaxUses: payload.MaxUses, MaxUsesPerUser: maxUsesPerUser})
		if err != nil {
			sellerError(w, err)
			return
		}
		w.WriteHeader(201)
		json.NewEncoder(w).Encode(item)
		return
	case "change-requests":
		w.Header().Set("Cache-Control", "private, no-store")
		if r.Method == http.MethodGet {
			state, err := repo.StoreIdentityChanges(r.Context(), claims.UserID, store.ID)
			if err != nil {
				sellerError(w, err)
				return
			}
			t01WriteJSON(w, http.StatusOK, state)
			return
		}
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		var payload struct {
			Kind  string `json:"kind"`
			Value string `json:"value"`
		}
		if decodeMoneyJSON(r.Body, &payload) != nil {
			http.Error(w, `{"error":"Invalid request"}`, 400)
			return
		}
		if payload.Kind != "custom_domain" {
			change, err := repo.RequestStoreIdentityChange(r.Context(), claims.UserID, store.ID, payload.Kind, payload.Value)
			if err != nil {
				sellerError(w, err)
				return
			}
			// Keep the existing Store fields for clients with an older bundle.
			t01WriteJSON(w, http.StatusOK, struct {
				*domain.Store
				Change repository.StoreIdentityChange `json:"change"`
			}{store, change})
			return
		}
		requestID, err := repo.RequestStoreChangeReceipt(r.Context(), claims.UserID, slug, payload.Kind, payload.Value)
		if err != nil {
			sellerError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, struct {
			*domain.Store
			RequestID string `json:"requestId"`
		}{store, requestID})
		return
	default:
		http.NotFound(w, r)
		return
	}
	if err != nil {
		sellerError(w, err)
		return
	}
	updated, err := repo.GetStoreBySlug(r.Context(), slug)
	if err != nil {
		sellerError(w, err)
		return
	}
	json.NewEncoder(w).Encode(updated)
}

func handleSellerTickets(w http.ResponseWriter, r *http.Request, repo *repository.StoreRepository) {
	handleAccountSupportTickets(w, r, repo, nil)
}
