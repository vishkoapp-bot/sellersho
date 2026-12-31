package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/mail"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/bank"
	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/phone"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

type SupplierHandlers struct {
	supplierRepo                  *repository.SupplierRepository
	pricingRepo                   *repository.PricingRepository
	tapinRepo                     *repository.TapinRepository
	networkVolumeIncentiveEnabled bool
}

func NewSupplierHandlers(supplierRepo *repository.SupplierRepository, _ *auth.JWTService, networkVolumeIncentiveEnabled bool) *SupplierHandlers {
	return &SupplierHandlers{
		supplierRepo:                  supplierRepo,
		networkVolumeIncentiveEnabled: networkVolumeIncentiveEnabled,
	}
}

// WithPricingRepository attaches the pricing repository used by the
// governed price-increase path (gap 11) and the admin price-increase
// queue. It is a setter rather than a constructor argument so existing
// call sites (and tests) keep compiling unchanged.
func (h *SupplierHandlers) WithPricingRepository(pricingRepo *repository.PricingRepository) *SupplierHandlers {
	h.pricingRepo = pricingRepo
	return h
}

// WithTapinRepository attaches the Tapin repository used by the
// supplier Tapin boxes endpoint (gaps 1-3). Setter rather than a
// constructor argument, same rationale as WithPricingRepository.
func (h *SupplierHandlers) WithTapinRepository(tapinRepo *repository.TapinRepository) *SupplierHandlers {
	h.tapinRepo = tapinRepo
	return h
}

// 1. POST /api/v1/auth/supplier/register
func (h *SupplierHandlers) HandleRegister(w http.ResponseWriter, r *http.Request) {
	h.register(w, r, "")
}

func (h *SupplierHandlers) HandleActivate(w http.ResponseWriter, r *http.Request) {
	claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil || claims.UserID == "" {
		writeSessionError(w, nil)
		return
	}
	h.register(w, r, claims.UserID)
}

func supplierHasText(s string) bool {
	for _, c := range s {
		if unicode.IsLetter(c) && c != 'ـ' || unicode.IsDigit(c) {
			return true
		}
	}
	return false
}
func supplierContactValid(name, email string) bool {
	addr, err := mail.ParseAddress(email)
	return supplierHasText(name) && utf8.RuneCountInString(name) <= 100 && len(email) <= 254 && err == nil && addr.Address == email && strings.Contains(strings.SplitN(email, "@", 2)[1], ".")
}
func (h *SupplierHandlers) register(w http.ResponseWriter, r *http.Request, userID string) {
	w.Header().Set("Content-Type", "application/json")
	var req struct {
		CompanyName             string `json:"company_name"`
		ContactPerson           string `json:"contact_person"`
		Phone                   string `json:"phone"`
		Email                   string `json:"email"`
		WarehouseCity           string `json:"warehouse_city"`
		AcceptedContractVersion *int   `json:"accepted_contract_version"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.CompanyName) == "" {
		http.Error(w, `{"error":"نام شرکت یا برند الزامی است."}`, http.StatusBadRequest)
		return
	}
	// B2 (round 2): the phone is the supplier's login identity (OTP
	// re-login) — it is required and must be a valid 09xxxxxxxxx
	// mobile. No fabricated number is ever stored.
	if userID == "" && !phone.IsValid(req.Phone) {
		http.Error(w, `{"error":"phone must be a valid Iranian mobile (09xxxxxxxxx)"}`, http.StatusBadRequest)
		return
	}

	req.ContactPerson = strings.TrimSpace(req.ContactPerson)
	req.Email = strings.TrimSpace(req.Email)
	req.WarehouseCity = strings.TrimSpace(req.WarehouseCity)
	if !supplierContactValid(req.ContactPerson, req.Email) || !supplierHasText(req.WarehouseCity) || utf8.RuneCountInString(req.WarehouseCity) > 50 || !supplierHasText(req.CompanyName) {
		t01WriteJSON(w, 400, map[string]string{"error": "نام کسب‌وکار، نام مالک، ایمیل معتبر و شهر انبار الزامی است."})
		return
	}
	if req.AcceptedContractVersion == nil || *req.AcceptedContractVersion < 1 {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نسخهٔ قرارداد را مشخص کنید."})
		return
	}
	var supplier *domain.Supplier
	var err error
	if userID != "" {
		_, supplier, err = h.supplierRepo.ActivateSupplier(r.Context(), userID, strings.TrimSpace(req.CompanyName), req.ContactPerson, uuid.NewString(), req.WarehouseCity, *req.AcceptedContractVersion, req.Email)
	} else {
		_, supplier, err = h.supplierRepo.RegisterSupplierWithContract(
			r.Context(), strings.TrimSpace(req.CompanyName), req.ContactPerson, uuid.NewString(), req.Phone, req.Email, req.WarehouseCity, *req.AcceptedContractVersion,
		)
	}
	if err != nil {
		if errors.Is(err, repository.ErrContractUnavailable) {
			writeContractUnavailable(w)
			return
		}
		if errors.Is(err, repository.ErrSupplierContractVersionChanged) {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "contract_version_changed", "error": "متن جدید قرارداد را بخوانید و دوباره تأیید کنید."})
			return
		}
		if errors.Is(err, repository.ErrInvalidSupplierPhone) {
			http.Error(w, `{"error":"phone must be a valid Iranian mobile (09xxxxxxxxx)"}`, http.StatusBadRequest)
			return
		}
		if errors.Is(err, repository.ErrSupplierMobileTaken) {
			t01WriteJSON(w, http.StatusConflict, map[string]string{"code": "mobile_already_registered", "error": "این شماره موبایل قبلاً ثبت شده است. برای ادامه وارد حساب خود شوید."})
			return
		}
		if errors.Is(err, repository.ErrSupplierAccessRestricted) {
			t01WriteJSON(w, http.StatusForbidden, map[string]string{"code": "supplier_access_restricted", "error": "این حساب سابقهٔ همکاری تأمین دارد. برای بررسی دسترسی با پشتیبانی تماس بگیرید."})
			return
		}
		writeInternalError(w, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"supplierId": supplier.ID,
	})
}

func getSupplierIDFromContext(r *http.Request, repo *repository.SupplierRepository) string {
	if supplierID, ok := r.Context().Value(supplierIDKey).(string); ok {
		return supplierID
	}
	claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if ok && claims != nil && claims.UserID != "" && repo != nil {
		sup, err := repo.GetSupplierByUserID(r.Context(), claims.UserID)
		if err == nil && sup != nil {
			return sup.ID
		}
	}
	return ""
}

// derivedSupportsDirectShipping (gap 13) is the ONLY value DTOs
// emit for supportsDirectShipping: the capability is DERIVED from
// the supplier's shipping-method toggles (direct == enabled), the
// same source routing.ResolveItemRouting reads. The stored
// suppliers.supports_direct_shipping column is inert legacy — its
// write path (HandleUpdateShippingSettings +
// UpdateDirectShippingSetting) is removed — and is used here only
// as the fallback when the toggles cannot be loaded.
func derivedSupportsDirectShipping(ctx context.Context, repo *repository.SupplierRepository, supplierID string, stored bool) bool {
	if repo == nil || supplierID == "" {
		return stored
	}
	methods, err := repo.ListSupplierShippingMethods(ctx, supplierID)
	if err != nil {
		return stored
	}
	for _, m := range methods {
		if m.Method == "direct" {
			return m.Status == "enabled"
		}
	}
	return false
}

// 3. GET /api/v1/supplier/profile
func (h *SupplierHandlers) HandleGetProfile(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	var userID string
	if claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims); ok && claims != nil {
		userID = claims.UserID
	}
	var sup *domain.Supplier
	var err error
	if scopedID, ok := r.Context().Value(supplierIDKey).(string); ok {
		sup, err = h.supplierRepo.GetSupplierByID(r.Context(), scopedID)
	} else if userID != "" {
		sup, err = h.supplierRepo.GetSupplierByUserID(r.Context(), userID)
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if sup == nil {
		http.Error(w, `{"error":"Supplier profile not found"}`, http.StatusNotFound)
		return
	}

	_, permissions, _, accessErr := h.supplierRepo.GetSupplierAccess(r.Context(), userID)
	if accessErr != nil {
		writeInternalError(w, accessErr)
		return
	}
	var owner *repository.SupplierOwnerContact
	if sup.OwnerUserID != nil && *sup.OwnerUserID == userID && userID != "" {
		owner, err = h.supplierRepo.GetSupplierOwnerContact(r.Context(), sup.ID)
		if err != nil {
			writeInternalError(w, err)
			return
		}
	}
	w.Header().Set("Cache-Control", "private, no-store")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"ownerContact":             owner,
		"permissions":              permissions,
		"id":                       sup.ID,
		"name":                     sup.Name,
		"company_name":             sup.Name,
		"rating":                   sup.Rating,
		"total_products":           sup.TotalProducts,
		"delivery_score":           sup.DeliveryScore,
		"warehouse_city":           sup.WarehouseCity,
		"warehouse_city_confirmed": sup.WarehouseCityConfirmed,
		"logo_url":                 sup.LogoURL,
		"description":              sup.Description,
		"badge":                    sup.Badge,
		"supportsDirectShipping":   derivedSupportsDirectShipping(r.Context(), h.supplierRepo, sup.ID, sup.SupportsDirectShipping),
		"approvalStatus":           sup.ApprovalStatus,
		"signedContractVersion":    sup.SignedContractVersion,
		"defaultMarkupType":        sup.DefaultMarkupType,
		"defaultMarkupValue":       sup.DefaultMarkupValue,
		"warehouseCityConfirmed":   sup.WarehouseCityConfirmed,
		"warehouseCitySource":      sup.WarehouseCitySource,
		"tapinShopId":              sup.TapinShopID,
		"tapinConnected":           sup.TapinShopID != nil && *sup.TapinShopID != "",
	})
}

// proposalMeasurementInt reads one measurement field from a propose
// payload. JSON numbers decode as float64; plain ints are accepted too
// (dossier tooling). Missing, non-numeric or non-positive values report
// as absent — the form's rule is "present and > 0" for all four fields.
func proposalMeasurementInt(payload map[string]interface{}, keys ...string) (int, bool) {
	for _, key := range keys {
		switch v := payload[key].(type) {
		case float64:
			if v > 0 {
				return int(v), true
			}
		case int:
			if v > 0 {
				return v, true
			}
		case int64:
			if v > 0 {
				return int(v), true
			}
		case json.Number:
			if n, err := v.Int64(); err == nil && n > 0 {
				return int(n), true
			}
		}
	}
	return 0, false
}

// missingProposalMeasurements returns the Persian names of the required
// proposal measurements that are absent or non-positive (gap 8).
func missingProposalMeasurements(payload map[string]interface{}) []string {
	var missing []string
	if _, ok := proposalMeasurementInt(payload, "weightGrams", "weight_grams"); !ok {
		missing = append(missing, "وزن")
	}
	if _, ok := proposalMeasurementInt(payload, "lengthMm", "length_mm"); !ok {
		missing = append(missing, "طول")
	}
	if _, ok := proposalMeasurementInt(payload, "widthMm", "width_mm"); !ok {
		missing = append(missing, "عرض")
	}
	if _, ok := proposalMeasurementInt(payload, "heightMm", "height_mm"); !ok {
		missing = append(missing, "ارتفاع")
	}
	return missing
}

// 4. POST /api/v1/supplier/products/propose
func (h *SupplierHandlers) HandleProposeProduct(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	var payload map[string]interface{}
	if err := decodeMoneyJSON(r.Body, &payload, true); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	version, _ := payload["schemaVersion"].(float64)
	if version != 2 {
		http.Error(w, `{"error":"Product schema version 2 is required"}`, http.StatusBadRequest)
		return
	}
	if payload["productType"] != "simple" && payload["productType"] != "variable" {
		http.Error(w, `{"error":"Product type is required"}`, http.StatusBadRequest)
		return
	}
	if err := repository.ValidateProductVariationProposal(payload); err != nil {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}
	niches, ok := payload["nicheIds"].([]interface{})
	if !ok || len(niches) != 1 {
		http.Error(w, `{"error":"Exactly one product niche is required"}`, http.StatusBadRequest)
		return
	}
	niche, ok := niches[0].(string)
	if !ok || strings.TrimSpace(niche) == "" {
		http.Error(w, `{"error":"Invalid product niche"}`, http.StatusBadRequest)
		return
	}

	payload["supplierId"] = supplierID
	payload["supplier_id"] = supplierID

	prodID := fmt.Sprintf("prod-%d", time.Now().UnixNano()/1e6)
	title, _ := payload["title"].(string)
	slug, _ := payload["slug"].(string)
	if slug == "" {
		slug = prodID
	}
	catSlug, _ := payload["categorySlug"].(string)
	if supplierID == "" {
		http.Error(w, `{"error":"Supplier required"}`, http.StatusForbidden)
		return
	}
	var cost int64
	switch v := payload["supplierBaseCost"].(type) {
	case float64:
		cost = int64(v)
	case int64:
		cost = v
	}
	var stock int
	switch v := payload["stock"].(type) {
	case float64:
		stock = int(v)
	case int:
		stock = v
	}
	fulfillmentMethod, _ := payload["fulfillmentMethod"].(string)
	if strings.TrimSpace(title) == "" || len(title) > 500 || cost <= 0 || stock < 0 {
		http.Error(w, `{"error":"Title, positive cost and nonnegative stock required"}`, http.StatusBadRequest)
		return
	}

	// Gap 8 (supplier-flow audit): the measurements gate used to be
	// frontend-only — the form refuses to submit without weight + all
	// three dimensions («بدون آن‌ها پیشنهاد تأیید نمی‌شود»), but this
	// handler never checked, so non-form proposals reached approval with
	// no measurements and were born unmeasurable (putaway then blocks
	// until measurement_status='verified'). Enforce the same rule here,
	// naming what is missing. Values arrive exactly as the form sends
	// them: weightGrams (grams), lengthMm/widthMm/heightMm (millimetres).
	if missing := missingProposalMeasurements(payload); len(missing) > 0 {
		msg := "وزن و ابعاد کالا ناقص است؛ این موارد الزامی‌اند و وارد نشده‌اند: " + strings.Join(missing, "، ") +
			". وزن (گرم) و هر سه بُعد کالا (طول، عرض و ارتفاع) الزامی است؛ بدون آن‌ها پیشنهاد تأیید نمی‌شود."
		body, _ := json.Marshal(map[string]string{"error": msg})
		http.Error(w, string(body), http.StatusBadRequest)
		return
	}

	if !validProposalMedia(payload) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "عکس کالا و تنوع‌ها را از دستگاه بارگذاری کنید."})
		return
	}
	imageUrl, _ := payload["imageUrl"].(string)
	if imageUrl == "" {
		imageUrl, _ = payload["image_url"].(string)
	}
	if imageUrl == "" {
		imageUrl, _ = payload["image"].(string)
	}
	if imageUrl == "" {
		for _, key := range []string{"imageUrls", "image_urls", "images"} {
			if images, ok := payload[key].([]any); ok && len(images) > 0 {
				imageUrl, _ = images[0].(string)
				break
			}
		}
	}
	description, _ := payload["description"].(string)
	brand, _ := payload["brand"].(string)
	noBrand, _ := payload["noBrand"].(bool)
	days, _ := payload["preparationDays"].(float64)
	switch {
	case fulfillmentMethod != "warehouse" && fulfillmentMethod != "supplier_direct":
		t01WriteJSON(w, 400, map[string]string{"error": "روش ارسال را انتخاب کنید."})
		return
	case strings.TrimSpace(catSlug) == "":
		t01WriteJSON(w, 400, map[string]string{"error": "دسته‌بندی کالا را انتخاب کنید."})
		return
	case imageUrl == "":
		t01WriteJSON(w, 400, map[string]string{"error": "حداقل یک تصویر برای کالا لازم است."})
		return
	case strings.TrimSpace(brand) == "" && !noBrand:
		t01WriteJSON(w, 400, map[string]string{"error": "برند کالا را مشخص کنید یا بدون برند را انتخاب کنید."})
		return
	case utf8.RuneCountInString(strings.TrimSpace(description)) < 30:
		t01WriteJSON(w, 400, map[string]string{"error": "توضیحات محصول باید حداقل ۳۰ نویسه باشد."})
		return
	case days < 1 || days > 365 || days != float64(int(days)):
		t01WriteJSON(w, 400, map[string]string{"error": "زمان آماده‌سازی باید بین ۱ و ۳۶۵ روز باشد."})
		return
	}
	payload["imageUrl"] = imageUrl
	payload["image_url"] = imageUrl
	prepDays := int(days)

	payload["product_id"] = prodID
	proposalID, err := h.supplierRepo.ProposeProduct(r.Context(), supplierID, payload)
	if err != nil {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		_ = json.NewEncoder(w).Encode(map[string]string{"error": err.Error()})
		return
	}

	var specsMap map[string]interface{}
	if rawSpecs, ok := payload["specs"].(map[string]interface{}); ok {
		specsMap = rawSpecs
	} else {
		specsMap = make(map[string]interface{})
	}

	warehouseName, _ := payload["warehouse"].(string)
	if warehouseName == "" {
		warehouseName, _ = payload["warehouseName"].(string)
	}
	if warehouseName == "" {
		warehouseName = "انبار مرکزی تهران"
	}

	isOriginal := true
	if orig, ok := payload["isOriginal"].(bool); ok {
		isOriginal = orig
	}

	prod := domain.Product{
		ID:                prodID,
		Title:             title,
		Slug:              slug,
		CategorySlug:      catSlug,
		SupplierID:        supplierID,
		SupplierBaseCost:  cost,
		OriginalPrice:     cost + 500000,
		PlatformMargin:    100000,
		Stock:             stock,
		IsOriginal:        isOriginal,
		FulfillmentMethod: fulfillmentMethod,
		ImageURL:          imageUrl,
		Description:       description,
		Specs:             specsMap,
		WarehouseName:     warehouseName,
		PreparationDays:   prepDays,
	}
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":     true,
		"proposal_id": proposalID,
		"product_id":  prodID,
		"image_url":   imageUrl,
		"id":          proposalID,
		"status":      "pending",
		"product": map[string]interface{}{
			"id":                prod.ID,
			"title":             prod.Title,
			"slug":              prod.Slug,
			"categorySlug":      prod.CategorySlug,
			"supplierId":        prod.SupplierID,
			"supplierBaseCost":  prod.SupplierBaseCost,
			"stock":             prod.Stock,
			"fulfillmentMethod": prod.FulfillmentMethod,
			"imageUrl":          imageUrl,
			"description":       description,
			"specs":             specsMap,
			"warehouse":         warehouseName,
			"preparationDays":   prepDays,
			"isOriginal":        isOriginal,
		},
	})
}

// 5. GET /api/v1/supplier/products/proposals
func (h *SupplierHandlers) HandleGetProposals(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	var proposals []map[string]interface{}
	var err error
	// This exact admin route is protected by RequireRoles in main.go.
	// Admins have no supplier scope; applying that filter hides all submissions.
	if r.URL.Path == "/api/v1/admin/products/proposals" {
		proposals, err = h.supplierRepo.GetAllProposals(r.Context())
	} else {
		proposals, err = h.supplierRepo.GetSupplierProposals(r.Context(), supplierID)
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if proposals == nil {
		proposals = []map[string]interface{}{}
	}
	json.NewEncoder(w).Encode(proposals)
}

// 6. POST /api/v1/admin/products/approve/:proposal_id
//
// GAP 20: the {approved} body field is honoured. An explicit
// {"approved": false} (with an optional "reason", falling back to
// "notes") runs the proposal rejection path instead of approving;
// {"approved": true} — and every pre-existing caller that sends no
// field at all — keeps the original approve behaviour, so the field
// is a *bool to keep "absent" distinct from an explicit false.
func (h *SupplierHandlers) HandleApproveProposal(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(r.URL.Path, "/")
	proposalID := parts[len(parts)-1]

	var req struct {
		Approved *bool  `json:"approved"`
		Notes    string `json:"notes"`
		Reason   string `json:"reason"`
	}
	decoder := json.NewDecoder(r.Body)
	err := decoder.Decode(&req)
	if err != io.EOF && (err != nil || decoder.Decode(new(any)) != io.EOF) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "Invalid payload"})
		return
	}

	if req.Approved != nil && !*req.Approved {
		reason := req.Reason
		if reason == "" {
			reason = req.Notes
		}
		if err := h.supplierRepo.RejectProposal(r.Context(), proposalID, reason); err != nil {
			if errors.Is(err, repository.ErrProposalNotPending) {
				http.Error(w, `{"error":"Proposal is not pending"}`, http.StatusConflict)
				return
			}
			writeInternalError(w, err)
			return
		}
		json.NewEncoder(w).Encode(map[string]interface{}{
			"success": true,
			"status":  "rejected",
		})
		return
	}

	productID, err := h.supplierRepo.ApproveProposal(r.Context(), proposalID, req.Notes)
	if err != nil {
		writeProposalPublicationError(w, err)
		return
	}

	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"product_id": productID,
		"status":     "approved",
	})
}

// 7. GET /api/v1/supplier/products
func (h *SupplierHandlers) HandleGetProducts(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	products, err := h.supplierRepo.GetSupplierProducts(r.Context(), supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if products == nil {
		products = []repository.SupplierCatalogProduct{}
	}
	json.NewEncoder(w).Encode(products)
}

func (h *SupplierHandlers) HandleGetReturns(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	list, err := h.supplierRepo.GetReturnRequests(r.Context(), getSupplierIDFromContext(r, h.supplierRepo))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(list)
}
func (h *SupplierHandlers) HandleCreateReturn(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	var req struct {
		VariantID        string `json:"variantId"`
		ProductID        string `json:"productId"`
		Quantity         int    `json:"quantity"`
		CollectionMethod string `json:"collectionMethod"`
		Reason           string `json:"reason"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		http.Error(w, `{"error":"Invalid payload"}`, 400)
		return
	}
	item, err := h.supplierRepo.CreateReturnRequestForVariantWithIdempotency(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), req.ProductID, req.VariantID, req.Quantity, req.CollectionMethod, req.Reason, r.Header.Get("Idempotency-Key"), callerUserID(r))
	if err != nil {
		if errors.Is(err, repository.ErrSupplierReturnVariantUnresolved) {
			http.Error(w, `{"error":"supplier_return_variant_unresolved"}`, http.StatusConflict)
			return
		}
		http.Error(w, fmt.Sprintf(`{"error":"%s"}`, err), http.StatusBadRequest)
		return
	}
	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(item)
}

func callerUserID(r *http.Request) string {
	if claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims); ok && claims != nil {
		return claims.UserID
	}
	return ""
}

func (h *SupplierHandlers) HandleCancelReturn(w http.ResponseWriter, r *http.Request) {
	returnID := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/api/v1/supplier/returns/"), "/cancel")
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid payload"}`, http.StatusBadRequest)
		return
	}
	if err := h.supplierRepo.CancelReturn(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), returnID, req.Reason, callerUserID(r)); err != nil {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"success": true, "returnId": returnID, "status": "cancelled"})
}
func (h *SupplierHandlers) HandleGetWarranties(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	list, err := h.supplierRepo.GetWarrantyProperties(r.Context())
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(list)
}
func (h *SupplierHandlers) HandleRequestWarranty(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	var req struct {
		ProductID, Name, Description string
		Images                       []string `json:"images"`
	}
	if json.NewDecoder(r.Body).Decode(&req) != nil {
		http.Error(w, `{"error":"Invalid payload"}`, 400)
		return
	}
	for _, image := range req.Images {
		if !contentpolicy.UploadPath(image, "products") {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "تصویر ضمانت را بارگذاری کنید."})
			return
		}
	}
	id, err := h.supplierRepo.RequestWarrantyProperty(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), req.ProductID, req.Name, req.Description, req.Images)
	if err != nil {
		if errors.Is(err, repository.ErrWarrantyProductForbidden) {
			http.Error(w, `{"error":"product_not_owned_by_supplier"}`, http.StatusForbidden)
			return
		}
		http.Error(w, fmt.Sprintf(`{"error":"%s"}`, err), 400)
		return
	}
	w.WriteHeader(201)
	json.NewEncoder(w).Encode(map[string]interface{}{"success": true, "id": id, "status": "pending"})
}

// 8. PUT /api/v1/supplier/products/:id/stock
func (h *SupplierHandlers) HandleUpdateStock(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(strings.TrimSuffix(r.URL.Path, "/stock"), "/")
	productID := parts[len(parts)-1]

	var req struct {
		VariantID string `json:"variantId"`
		NewStock  *int   `json:"new_stock"`
		Reason    string `json:"reason"`
		Expected  *int   `json:"expected_stock"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.NewStock == nil || *req.NewStock < 0 || int64(*req.NewStock) > 2147483647 || len(req.Reason) > 2000 {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}
	if strings.TrimSpace(req.Reason) == "" {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]interface{}{"error": "علت اصلاح موجودی را وارد کنید؛ اگر این فیلد را نمی‌بینید صفحه را به‌روز کنید"})
		return
	}

	var precondition []repository.StockWorkspacePrecondition
	if req.Expected != nil {
		precondition = append(precondition, repository.StockWorkspacePrecondition{Stock: *req.Expected, Key: r.Header.Get("Idempotency-Key")})
	}
	result, err := h.supplierRepo.AdjustProductStock(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), productID, req.VariantID, *req.NewStock, req.Reason, callerUserID(r), precondition...)
	if err != nil {
		if writeSPNCXMintError(w, err) {
			return
		}
		status := http.StatusInternalServerError
		switch {
		case errors.Is(err, repository.ErrStockAdjustmentInput), errors.Is(err, repository.ErrStockSKURequired):
			status = http.StatusBadRequest
		case errors.Is(err, repository.ErrStockBelowHeld), errors.Is(err, repository.ErrStockOriginRequired), errors.Is(err, repository.ErrStockProjectionLimit), errors.Is(err, repository.ErrInsufficientInventory), errors.Is(err, repository.ErrVariantWorkspaceConflict):
			status = http.StatusConflict
		case errors.Is(err, repository.ErrStockOwnership), errors.Is(err, sql.ErrNoRows):
			status = http.StatusNotFound
		}
		if status == http.StatusInternalServerError {
			writeInternalError(w, err)
			return
		}
		w.WriteHeader(status)
		code := err.Error()
		if errors.Is(err, repository.ErrStockBelowHeld) {
			code = "stock_below_held"
		}
		if errors.Is(err, repository.ErrUnitCoverageGap) {
			code = "unit_coverage_gap"
		}
		json.NewEncoder(w).Encode(map[string]interface{}{"error": code})
		return
	}

	// Keep the flat SPNCX result and expose the documented product-level
	// projection on this supplier endpoint only. For tracked SKUs `stock`
	// is the SKU projection; both values come from the committed adjustment.
	json.NewEncoder(w).Encode(struct {
		repository.StockAdjustmentResult
		ProductStock int `json:"productStock"`
	}{StockAdjustmentResult: result, ProductStock: result.ProductStock})
}

// POST /api/v1/supplier/products/origin/bulk (G4, Batch 4b).
// Assigns one of the caller's own ACTIVE warehouses as the origin of the
// caller's NULL-origin supplier_direct products. Body:
// {warehouseId, productIds?: [...]} — omitted productIds assigns ALL such
// products; given ids assign only those (and only if they belong to the
// caller). Returns {assigned, warehouseId}; idempotent (a re-run assigns
// 0). A warehouse that is not the supplier's own active warehouse is
// refused with 404 and zero rows touched — the stock gate itself is not
// weakened and the profile city is never treated as an origin.
func (h *SupplierHandlers) HandleBulkAssignProductOrigin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		writeMethodNotAllowed(w)
		return
	}
	supplierID, ok := supplierLiveParitySupplierID(w, r, h)
	if !ok {
		return
	}
	var req struct {
		WarehouseID string   `json:"warehouseId"`
		ProductIDs  []string `json:"productIds"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}
	warehouseID := strings.TrimSpace(req.WarehouseID)
	if warehouseID == "" {
		http.Error(w, `{"error":"warehouseId is required"}`, http.StatusBadRequest)
		return
	}
	assigned, err := h.supplierRepo.BulkAssignProductOrigin(r.Context(), supplierID, warehouseID, req.ProductIDs)
	if err != nil {
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"Supplier warehouse not found"}`, http.StatusNotFound)
			return
		}
		writeInternalError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"assigned":    assigned,
		"warehouseId": warehouseID,
	})
}

// 9. PUT /api/v1/supplier/products/:id/pricing
// Gap 11: price DECREASES (and unchanged prices) take the direct path
// exactly as before. An INCREASE is governed by the recorded policy
// (migrations 202610310003 + 202610310006): it either auto-applies under
// the effective cap / an exception grant, or is queued as a pending
// review row and answered 202 with the Persian explanation.
func (h *SupplierHandlers) HandleUpdatePricing(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(strings.TrimSuffix(r.URL.Path, "/pricing"), "/")
	productID := parts[len(parts)-1]

	var req struct {
		NewSupplierBaseCost int64  `json:"new_supplier_base_cost"`
		Reason              string `json:"reason"`
	}
	if err := decodeMoneyJSON(r.Body, &req, true); err != nil || req.NewSupplierBaseCost <= 0 {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	supplierID := getSupplierIDFromContext(r, h.supplierRepo)
	currentCost, err := h.supplierRepo.GetSupplierProductBaseCost(r.Context(), supplierID, productID)
	if err != nil {
		writeInternalError(w, err)
		return
	}

	if req.NewSupplierBaseCost <= currentCost && h.pricingRepo == nil {
		err := h.supplierRepo.UpdateProductPricing(r.Context(), supplierID, productID, req.NewSupplierBaseCost, req.Reason)
		if err != nil {
			writeInternalError(w, err)
			return
		}

		json.NewEncoder(w).Encode(map[string]interface{}{
			"success":            true,
			"supplier_base_cost": req.NewSupplierBaseCost,
		})
		return
	}

	// Governed increase path. Without a pricing repository the increase
	// cannot be evaluated, so it is refused rather than applied ungated.
	if h.pricingRepo == nil {
		http.Error(w, `{"error":"Pricing governance unavailable"}`, http.StatusInternalServerError)
		return
	}
	result, err := h.pricingRepo.ApplyGovernedPriceIncrease(r.Context(), supplierID, productID, req.NewSupplierBaseCost, req.Reason)
	if err != nil {
		if errors.Is(err, repository.ErrPriceIncreaseDuplicatePending) {
			http.Error(w, `{"error":"برای این کالا یک درخواست افزایش قیمت در حال بررسی وجود دارد."}`, http.StatusConflict)
			return
		}
		if errors.Is(err, repository.ErrGovernedProductNotFound) {
			writeInternalError(w, err)
			return
		}
		writeInternalError(w, err)
		return
	}

	if result.Applied {
		resp := map[string]interface{}{
			"success":            true,
			"supplier_base_cost": req.NewSupplierBaseCost,
			"applied":            true,
			"autoApproved":       result.AutoApproved,
		}
		if result.RequestID != "" {
			resp["requestId"] = result.RequestID
		}
		json.NewEncoder(w).Encode(resp)
		return
	}

	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":   false,
		"status":    "pending_review",
		"requestId": result.RequestID,
		"pct":       result.Pct,
		"capPct":    result.CapPct,
		"reason":    result.Reason,
		"message":   priceIncreasePendingMessage(result.Reason),
	})
}

// priceIncreasePendingMessage maps a governance reason to the supplier-
// facing Persian explanation. exception_cap deliberately reuses the
// above_cap message: from the supplier's side both mean "above the cap
// that applies to this product, queued for management review".
func priceIncreasePendingMessage(reason string) string {
	switch reason {
	case "locked":
		return "افزایش قیمت در بازهٔ قفل‌شده نیازمند تأیید مدیریت است؛ درخواست شما ثبت شد و پس از بررسی اعمال می‌شود."
	case "agreement":
		return "این کالا تحت توافق ثبات قیمت است؛ درخواست افزایش شما برای بررسی مدیریت ثبت شد."
	default: // above_cap, exception_cap
		return "افزایش بیش از سقف مجاز نیازمند بررسی مدیریت است؛ درخواست شما ثبت شد."
	}
}

// 10. POST /api/v1/supplier/inbounds/create
func (h *SupplierHandlers) HandleCreateInbound(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	var payload map[string]interface{}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	inboundID, err := h.supplierRepo.CreateInbound(r.Context(), supplierID, payload)
	if err != nil {
		if errors.Is(err, repository.ErrInboundProductForbidden) {
			t01WriteJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
			return
		}
		if errors.Is(err, repository.ErrInboundProvenance) || errors.Is(err, repository.ErrInsufficientInventory) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		if errors.Is(err, repository.ErrInboundInput) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return
		}
		writeInternalError(w, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":    true,
		"inbound_id": inboundID,
		"id":         inboundID,
	})
}

// 11. GET /api/v1/supplier/inbounds
func (h *SupplierHandlers) HandleGetInbounds(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	list, err := h.supplierRepo.GetSupplierInbounds(r.Context(), supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if list == nil {
		list = []repository.InboundShipment{}
	}
	json.NewEncoder(w).Encode(list)
}

// 12. GET /api/v1/supplier/inbounds/:id
func (h *SupplierHandlers) HandleGetInboundByID(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	supplierID, ok := supplierLiveParitySupplierID(w, r, h)
	if !ok {
		return
	}
	inboundID, ok := strings.CutPrefix(r.URL.Path, "/api/v1/supplier/inbounds/")
	if !ok || inboundID == "" || strings.Contains(inboundID, "/") {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "محموله یافت نشد."})
		return
	}

	inb, err := h.supplierRepo.GetSupplierInboundByID(r.Context(), supplierID, inboundID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if inb == nil {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "محموله یافت نشد."})
		return
	}
	t01WriteJSON(w, http.StatusOK, inb)
}

// POST /api/v1/supplier/inbounds/:id/dispatch (FIX 45, live tn
// «ارسال شد» button): scheduled -> in_transit + dispatched_at.
func (h *SupplierHandlers) HandleDispatchInbound(w http.ResponseWriter, r *http.Request, inboundID string) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)
	if err := h.supplierRepo.DispatchInbound(r.Context(), supplierID, inboundID); err != nil {
		if errors.Is(err, repository.ErrInboundProvenance) || errors.Is(err, repository.ErrInsufficientInventory) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"inbound not found or not scheduled"}`, http.StatusNotFound)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"success": true})
}

// POST /api/v1/supplier/inbounds/:id/cancel (FIX 45, live tn «لغو»
// button): scheduled -> cancelled.
func (h *SupplierHandlers) HandleCancelInbound(w http.ResponseWriter, r *http.Request, inboundID string) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)
	if err := h.supplierRepo.CancelInbound(r.Context(), supplierID, inboundID); err != nil {
		if errors.Is(err, repository.ErrInboundProvenance) || errors.Is(err, repository.ErrInsufficientInventory) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"inbound not found or not scheduled"}`, http.StatusNotFound)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"success": true})
}

// PUT /api/v1/supplier/products/:id/supply-option
func (h *SupplierHandlers) HandleUpdateSupplyOption(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(strings.TrimSuffix(r.URL.Path, "/supply-option"), "/")
	productID := parts[len(parts)-1]
	var req struct {
		SupplyOption string `json:"supply_option"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}
	if err := h.supplierRepo.UpdateProductSupplyOption(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), productID, req.SupplyOption); err != nil {
		if strings.HasPrefix(err.Error(), "invalid supply_option") {
			http.Error(w, fmt.Sprintf(`{"error":%q}`, err.Error()), http.StatusBadRequest)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"success": true, "supply_option": req.SupplyOption})
}

// 14. POST /api/v1/supplier/campaigns/create
func (h *SupplierHandlers) HandleCreateCampaign(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	var payload map[string]interface{}
	if err := json.NewDecoder(r.Body).Decode(&payload); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	campaignID, err := h.supplierRepo.CreateCampaign(r.Context(), supplierID, payload)
	if err != nil {
		writeInternalError(w, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":     true,
		"campaign_id": campaignID,
		"id":          campaignID,
	})
}

// 15. GET /api/v1/supplier/campaigns/:id/stats
func (h *SupplierHandlers) HandleGetCampaignStats(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(strings.TrimSuffix(r.URL.Path, "/stats"), "/")
	campaignID := parts[len(parts)-1]

	stats, err := h.supplierRepo.GetCampaignStats(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), campaignID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if stats == nil {
		http.NotFound(w, r)
		return
	}
	json.NewEncoder(w).Encode(stats)
}

// 16. GET /api/v1/supplier/sales-report
func (h *SupplierHandlers) HandleGetSalesReport(w http.ResponseWriter, r *http.Request) {
	if !t01MethodOnly(w, r, http.MethodGet) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)
	startDate := r.URL.Query().Get("start_date")
	endDate := r.URL.Query().Get("end_date")
	for _, value := range []string{startDate, endDate} {
		if value != "" {
			if _, err := time.Parse("2006-01-02", value); err != nil {
				http.Error(w, `{"error":"Invalid date"}`, http.StatusBadRequest)
				return
			}
		}
	}
	if startDate != "" && endDate != "" && startDate > endDate {
		http.Error(w, `{"error":"Invalid date range"}`, http.StatusBadRequest)
		return
	}

	report, err := h.supplierRepo.GetSalesReport(r.Context(), supplierID, startDate, endDate)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(report)
}

// 17. GET /api/v1/supplier/discrepancies
func (h *SupplierHandlers) HandleGetDiscrepancies(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	list, err := h.supplierRepo.GetDiscrepancies(r.Context(), supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(list)
}

// 18. POST /api/v1/supplier/discrepancies/:id/respond
func (h *SupplierHandlers) HandleRespondDiscrepancy(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	parts := strings.Split(strings.TrimSuffix(r.URL.Path, "/respond"), "/")
	discrepancyID := parts[len(parts)-1]

	var req struct {
		Response        string `json:"response"`
		ResolutionOffer string `json:"resolution_offer"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	if strings.TrimSpace(req.Response) == "" {
		http.Error(w, `{"error":"Response required"}`, http.StatusBadRequest)
		return
	}
	err := h.supplierRepo.RespondDiscrepancy(r.Context(), getSupplierIDFromContext(r, h.supplierRepo), discrepancyID, req.Response, req.ResolutionOffer)
	if err != nil {
		if errors.Is(err, repository.ErrQCResponseExpired) || errors.Is(err, repository.ErrStoreInput) {
			http.Error(w, err.Error(), http.StatusConflict)
			return
		}
		if errors.Is(err, sql.ErrNoRows) {
			http.NotFound(w, r)
			return
		}
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success": true,
		"status":  "resolved",
	})
}

// 19. POST /api/v1/supplier/settlement/request
func (h *SupplierHandlers) HandleRequestSettlement(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	requestKey, ok := requireFinanceRequestKey(w, r)
	if !ok {
		return
	}
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	var req struct {
		Amount        int64  `json:"amount"`
		AccountID     string `json:"account_id"`
		Shaba         string `json:"shaba"`
		BankName      string `json:"bank_name"`
		AccountHolder string `json:"account_holder"`
	}
	if err := decodeMoneyJSON(r.Body, &req); err != nil {
		http.Error(w, `{"error":"Invalid request payload"}`, http.StatusBadRequest)
		return
	}

	var reqID string
	var err error
	if req.AccountID != "" {
		if req.Amount <= 0 || req.Shaba != "" || req.BankName != "" || req.AccountHolder != "" {
			http.Error(w, `{"error":"مبلغ معتبر و حساب بانکی مقصد را انتخاب کن."}`, http.StatusBadRequest)
			return
		}
		reqID, err = h.supplierRepo.RequestSettlementToAccount(r.Context(), supplierID, req.Amount, req.AccountID, requestKey)
	} else {
		verification := bank.VerifySheba(req.Shaba)
		if req.Amount <= 0 || !verification.IsValid || strings.TrimSpace(req.AccountHolder) == "" {
			http.Error(w, `{"error":"مبلغ، شماره شبای معتبر و نام صاحب حساب را وارد کن."}`, http.StatusBadRequest)
			return
		}
		if utf8.RuneCountInString(req.AccountHolder) > 100 {
			http.Error(w, `{"error":"نام صاحب حساب حداکثر ۱۰۰ نویسه است."}`, http.StatusBadRequest)
			return
		}
		req.Shaba = strings.ToUpper(strings.TrimSpace(req.Shaba))
		if !strings.HasPrefix(req.Shaba, "IR") {
			req.Shaba = "IR" + req.Shaba
		}
		reqID, err = h.supplierRepo.RequestSettlement(r.Context(), supplierID, req.Amount, req.Shaba, verification.BankName, req.AccountHolder, requestKey)
	}
	if err != nil {
		if errors.Is(err, repository.ErrSettlementAccountNotFound) {
			http.Error(w, `{"error":"حساب بانکی انتخاب‌شده پیدا نشد."}`, http.StatusNotFound)
			return
		}
		if errors.Is(err, repository.ErrFinancePrincipalUnresolved) {
			sellerError(w, err)
			return
		}
		if writeFinanceBusy(w, err) {
			return
		}
		if errors.Is(err, repository.ErrFinanceCommandConflict) {
			http.Error(w, `{"error":"Financial request payload conflict"}`, http.StatusConflict)
			return
		}
		// Gap 12: new settlement requests are frozen while the
		// supplier is suspended (409, like the balance conflict).
		if errors.Is(err, repository.ErrSupplierSuspended) {
			http.Error(w, `{"error":"ثبت برداشت برای این حساب موقتاً غیرفعال است. برای پیگیری به پشتیبانی پیام بده."}`, http.StatusConflict)
			return
		}
		if strings.Contains(err.Error(), "insufficient settlement balance") {
			http.Error(w, `{"error":"مبلغ درخواست بیشتر از موجودی قابل برداشت است."}`, http.StatusConflict)
			return
		}
		writeInternalError(w, err)
		return
	}

	w.WriteHeader(http.StatusCreated)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"success":           true,
		"payout_request_id": reqID,
		"id":                reqID,
	})
}

// 20. GET /api/v1/supplier/settlement/history
func (h *SupplierHandlers) HandleGetSettlementHistory(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	supplierID := getSupplierIDFromContext(r, h.supplierRepo)

	list, err := h.supplierRepo.GetSettlementHistory(r.Context(), supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	json.NewEncoder(w).Encode(list)
}

func writeSPNCXMintError(w http.ResponseWriter, err error) bool {
	var capErr *repository.UnitCapError
	switch {
	case errors.As(err, &capErr):
		w.WriteHeader(http.StatusConflict)
		json.NewEncoder(w).Encode(map[string]any{"error": "unit_cap_exceeded", "variant_id": capErr.VariantID, "spnc": capErr.SPNC, "cap": 9999, "requested": capErr.Requested, "available": capErr.Available})
	case errors.Is(err, repository.ErrUnitCodeCollision):
		http.Error(w, `{"error":"unit_code_collision"}`, http.StatusConflict)
	case errors.Is(err, repository.ErrInvalidUnitMint):
		http.Error(w, `{"error":"invalid_unit_mint"}`, http.StatusUnprocessableEntity)
	default:
		return false
	}
	return true
}
