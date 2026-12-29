package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/dependencybudget"
	"github.com/drup/platform/internal/phone"
	"github.com/drup/platform/internal/repository"
	"github.com/lib/pq"
)

const supplierIDKey contextKey = "supplierID"

func supplierPermissionForPath(method, path string) string {
	path = strings.TrimSuffix(path, "/")
	if path == "/api/v1/upload/product-image" {
		return "products.manage"
	}
	route, _ := strings.CutPrefix(path, "/api/v1/supplier/")
	// Resource identifiers can contain route names, so only fixed route
	// segments may select a permission.
	section, sub, _ := strings.Cut(route, "/")
	switch section {
	case "products":
		_, action, _ := strings.Cut(sub, "/")
		if action == "stock" {
			return "inventory.manage"
		}
		return "products.manage"
	case "notifications":
		return "profile.view"
	case "settlement", "sales-report":
		return "finance.manage"
	case "campaigns":
		return "marketing.manage"
	case "orders", "shipments", "warehouse-orders", "customer-returns", "return-shipping-charges", "shipping-methods", "shipping-sla":
		return "orders.manage"
	case "cartons", "inbounds", "discrepancies", "inventory", "returns", "warehouses", "stock-share":
		return "inventory.manage"
	case "addons", "brands", "catalog", "price-increases", "warranties", "exclusivity-challenges":
		return "products.manage"
	case "profile":
		if method == http.MethodGet && sub == "" {
			return "profile.view"
		}
	case "tapin":
		// Dispatchers can check saved credentials and package sizes.
		if sub == "boxes" || ((sub == "settings" || sub == "post-boxes") && method == http.MethodGet) ||
			(sub == "test" && method == http.MethodPost) {
			return "orders.manage"
		}
	}
	return "supplier.manage"
}

func supplierProductReadPermissions(method, path string) []string {
	if method != http.MethodGet {
		return nil
	}
	const products = "/api/v1/supplier/products"
	path = strings.TrimSuffix(path, "/")
	if path == products {
		return []string{"inventory.manage", "marketing.manage"}
	}
	if path == products+"/variant-workspace" {
		return []string{"inventory.manage"}
	}
	if sub, ok := strings.CutPrefix(path, products+"/"); ok {
		productID, action, _ := strings.Cut(sub, "/")
		if productID != "" && action == "variants" {
			return []string{"inventory.manage"}
		}
	}
	return nil
}

// GetSupplierAccess checks account and membership activity and supplier
// suspension on every request before applying the route's permission.
func RequireSupplierAccess(jwtService *auth.JWTService, repo *repository.SupplierRepository) func(http.HandlerFunc) http.HandlerFunc {
	return func(next http.HandlerFunc) http.HandlerFunc {
		return RequireRoles(jwtService, "supplier", "admin")(func(w http.ResponseWriter, r *http.Request) {
			claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
			if claims.HasDirectCapability("admin") {
				next(w, r)
				return
			}
			permission := supplierPermissionForPath(r.Method, r.URL.Path)
			supplierID, ok := supplierAccess(r, repo, permission)
			if !ok && r.URL.Path == "/api/v1/supplier/shipments" {
				// The exact collection is the carton workflow opened from inventory.
				supplierID, ok = supplierAccess(r, repo, "inventory.manage")
			}
			if !ok && permission == "products.manage" {
				for _, readPermission := range supplierProductReadPermissions(r.Method, r.URL.Path) {
					if supplierID, ok = supplierAccess(r, repo, readPermission); ok {
						break
					}
				}
			}
			if !ok {
				http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
				return
			}
			if !repo.OwnsSupplierResource(r.Context(), supplierID, r.URL.Path) {
				if sub, ok := strings.CutPrefix(r.URL.Path, "/api/v1/supplier/products/"); ok {
					if _, action := supplierUnitLabelRoute(sub); action != "" {
						writeSPNCXError(w, repository.ErrPrintProductNotFound)
						return
					}
				}
				http.Error(w, `{"error":"Resource does not belong to your supplier"}`, http.StatusForbidden)
				return
			}
			next(w, r.WithContext(context.WithValue(r.Context(), supplierIDKey, supplierID)))
		})
	}
}

func supplierAccess(r *http.Request, repo *repository.SupplierRepository, permission string) (string, bool) {
	claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil {
		return "", false
	}
	if repo == nil {
		return "", false
	}
	if claims.HasDirectCapability("admin") {
		return r.URL.Query().Get("supplierId"), true
	}
	supplierID, permissions, active, err := repo.GetSupplierAccess(r.Context(), claims.UserID)
	if err != nil || !active {
		return "", false
	}
	if permission == "profile.view" {
		return supplierID, true
	}
	for _, item := range permissions {
		if item == "supplier.manage" || item == permission {
			return supplierID, true
		}
	}
	return "", false
}

func handleSupplierMembersList(w http.ResponseWriter, r *http.Request, repo *repository.SupplierRepository) {
	supplierID, ok := supplierAccess(r, repo, "supplier.manage")
	if !ok {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}
	members, err := repo.ListMembers(r.Context(), supplierID)
	if err != nil {
		http.Error(w, `{"error":"Failed to load team"}`, http.StatusInternalServerError)
		return
	}
	json.NewEncoder(w).Encode(members)
}

type supplierMemberInviteInput struct {
	Mobile  string `json:"mobile"`
	RoleKey string `json:"roleKey"`
}

func (input *supplierMemberInviteInput) validate(w http.ResponseWriter) bool {
	input.Mobile = phone.Normalize(input.Mobile)
	if !phone.IsValid(input.Mobile) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "شماره موبایل همکار معتبر نیست."})
		return false
	}
	if _, valid := repository.SupplierRolePermissions[input.RoleKey]; !valid {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نقش انتخاب‌شده معتبر نیست."})
		return false
	}
	return true
}

func handleSupplierMemberInviteOTP(w http.ResponseWriter, r *http.Request, repo *repository.SupplierRepository, otpService *auth.OTPService) {
	supplierID, ok := supplierAccess(r, repo, "supplier.manage")
	if !ok || supplierID == "" {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	var req supplierMemberInviteInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اطلاعات دعوت همکار معتبر نیست."})
		return
	}
	if !req.validate(w) {
		return
	}
	claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	err := otpService.SendSupplierMemberOTP(r.Context(), supplierID, claims.UserID, req.Mobile, req.RoleKey)
	result := struct {
		ExpiresIn           int  `json:"expiresIn"`
		ResendAfter         int  `json:"resendAfter"`
		DeliveryUnconfirmed bool `json:"deliveryUnconfirmed,omitempty"`
	}{
		ExpiresIn:   int(auth.SupplierMemberOTPLifetime / time.Second),
		ResendAfter: int(auth.OTPResendCooldown / time.Second),
	}
	switch {
	case err == nil:
		t01WriteJSON(w, http.StatusOK, result)
	case errors.Is(err, auth.ErrOTPDeliveryUnknown):
		result.DeliveryUnconfirmed = true
		t01WriteJSON(w, http.StatusAccepted, result)
	case errors.Is(err, auth.ErrOTPCooldown):
		w.Header().Set("Retry-After", strconv.Itoa(result.ResendAfter))
		t01WriteJSON(w, http.StatusTooManyRequests, map[string]string{"error": "برای ارسال کد دوباره کمی صبر کنید."})
	case errors.Is(err, auth.ErrOTPStoreUnavailable), errors.Is(err, dependencybudget.ErrOverloaded):
		t01WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "سرویس ارسال کد موقتاً در دسترس نیست."})
	default:
		t01WriteJSON(w, http.StatusBadGateway, map[string]string{"error": "ارسال پیامک تأیید انجام نشد."})
	}
}

var supplierMemberUsernamePattern = regexp.MustCompile(`^[a-zA-Z0-9_.-]{3,50}$`)
var supplierMemberOTPPattern = regexp.MustCompile(`^[0-9]{6}$`)

func handleSupplierMemberCreate(w http.ResponseWriter, r *http.Request, repo *repository.SupplierRepository, otpService *auth.OTPService) {
	supplierID, ok := supplierAccess(r, repo, "supplier.manage")
	if !ok || supplierID == "" {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	var req struct {
		supplierMemberInviteInput
		FullName string `json:"fullName"`
		Username string `json:"username"`
		Code     string `json:"code"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&req); err != nil {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اطلاعات دعوت همکار معتبر نیست."})
		return
	}
	if !req.validate(w) {
		return
	}
	req.FullName = strings.TrimSpace(req.FullName)
	req.Username = strings.TrimSpace(req.Username)
	if req.FullName == "" || utf8.RuneCountInString(req.FullName) > 100 || !supplierMemberUsernamePattern.MatchString(req.Username) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نام و نام کاربری معتبر وارد کنید."})
		return
	}
	if !supplierMemberOTPPattern.MatchString(req.Code) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "کد شش‌رقمی تأیید موبایل الزامی است."})
		return
	}
	claims := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	verified, err := otpService.VerifySupplierMemberOTP(r.Context(), supplierID, claims.UserID, req.Mobile, req.RoleKey, req.Code)
	if err != nil {
		t01WriteJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "سرویس تأیید کد موقتاً در دسترس نیست."})
		return
	}
	if !verified {
		t01WriteJSON(w, http.StatusUnprocessableEntity, map[string]string{"error": "کد تأیید نادرست یا منقضی شده است."})
		return
	}
	member, err := repo.CreateMember(r.Context(), supplierID, claims.UserID, req.FullName, req.Username, req.Mobile, req.RoleKey)
	if err != nil {
		var pgErr *pq.Error
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"error": "این شماره موبایل یا نام کاربری قبلاً ثبت شده است."})
		} else {
			writeInternalError(w, err)
		}
		return
	}
	t01WriteJSON(w, http.StatusCreated, member)
}

func handleSupplierMemberStatus(w http.ResponseWriter, r *http.Request, repo *repository.SupplierRepository) {
	supplierID, ok := supplierAccess(r, repo, "supplier.manage")
	if !ok {
		http.Error(w, `{"error":"Forbidden"}`, http.StatusForbidden)
		return
	}
	var req struct {
		Active  *bool   `json:"active"`
		RoleKey *string `json:"roleKey"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request"}`, http.StatusBadRequest)
		return
	}
	memberID := strings.TrimPrefix(r.URL.Path, "/api/v1/supplier/team/")
	var err error
	if req.RoleKey != nil && req.Active == nil {
		if _, valid := repository.SupplierRolePermissions[*req.RoleKey]; !valid {
			http.Error(w, `{"error":"Invalid role"}`, http.StatusBadRequest)
			return
		}
		err = repo.UpdateMemberRole(r.Context(), supplierID, memberID, *req.RoleKey)
	} else if req.Active != nil && req.RoleKey == nil {
		err = repo.SetMemberActive(r.Context(), supplierID, memberID, *req.Active)
	} else {
		http.Error(w, `{"error":"Specify either active or roleKey"}`, http.StatusBadRequest)
		return
	}
	if err == sql.ErrNoRows {
		http.Error(w, `{"error":"Member not found"}`, http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, `{"error":"Could not update team member"}`, http.StatusInternalServerError)
		return
	}
	json.NewEncoder(w).Encode(map[string]bool{"success": true})
}
