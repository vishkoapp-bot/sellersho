package main

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
)

type stageGalleryKey struct{}
type liveResponseKey struct{}

var errRevisionInventoryAccess = errors.New("برای اصلاح موجودی، دسترسی مدیریت انبار لازم است.")

const productPrefix = "/api/v1/supplier/products/"

func canPublishProduct(r *http.Request) bool {
	claims, _ := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	return claims != nil && claims.HasCapability("super_admin")
}

// Only recognized product mutations are replayable. Neither a URL, a user
// identity, nor an HTTP header from the admin's browser selects the target.
func productAction(method, op string) string {
	parts := strings.Split(op, "/")
	for _, x := range parts {
		if x == "" || x == "." || x == ".." {
			return ""
		}
	}
	variant := len(parts) >= 3 && parts[0] == "variants"
	if variant {
		parts = parts[2:]
		if len(parts) == 1 && method == "PUT" && parts[0] != "images" {
			return map[string]string{"model": "مشخصات مدل", "physical": "وزن و ابعاد مدل", "cart-limits": "محدودیت خرید", "sale": "تخفیف مدل", "pricing": "قیمت مدل"}[parts[0]]
		}
	}
	if parts[0] == "images" {
		if method == "POST" && len(parts) == 1 {
			return "افزودن تصویر"
		}
		if method == "DELETE" && len(parts) == 2 {
			return "حذف تصویر"
		}
		if method == "PUT" && len(parts) == 2 && parts[1] == "reorder" {
			return "ترتیب تصاویر"
		}
		if !variant && method == "PUT" && len(parts) == 3 && parts[2] == "cover" {
			return "تصویر اصلی"
		}
		return ""
	}
	if variant {
		return ""
	}
	if method == "POST" {
		return map[string]string{"variants": "افزودن مدل", "variants/bulk": "افزودن مدل‌ها", "origin/bulk": "مبدأ گروهی"}[op]
	}
	if method != "PUT" {
		return ""
	}
	return map[string]string{"revision": "ویرایش یکپارچهٔ کالا", "details": "اطلاعات کالا", "availability": "وضعیت فروش", "pricing": "قیمت کالا", "stock": "موجودی", "supply-option": "زمان آماده‌سازی", "origin": "مبدأ ارسال"}[op]
}

func (h *SupplierHandlers) productEndpoint(uploadDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sub := strings.TrimPrefix(r.URL.Path, productPrefix)
		product, op, _ := strings.Cut(sub, "/")
		supplier := getSupplierIDFromContext(r, h.supplierRepo)
		if r.Method == "GET" && op == "details" {
			raw, err := h.supplierRepo.ReadProductDetails(r.Context(), supplier, product)
			if err != nil {
				writeAmendmentError(w, err)
				return
			}
			t01WriteJSON(w, 200, raw)
			return
		}
		if r.Method == "GET" || r.Method == "POST" && op == "labels/print" {
			h.dispatchProduct(w, r, uploadDir)
			return
		}
		if sub == "origin/bulk" {
			product = sub
			op = sub
		}
		action := productAction(r.Method, op)
		if action == "" || product == "" || op == "origin/bulk" && product != op {
			http.NotFound(w, r)
			return
		}
		queue := func(changes []byte) {
			a := repository.ProductAmendment{Product: product, Operation: op, Method: r.Method, Action: action, Actor: callerUserID(r), Changes: changes, Key: r.Header.Get("Idempotency-Key")}
			// Preserve the stock and price workspace receipts, but only write
			// them to the HTTP client once the entire edit has committed.
			var standalone productResponse
			ctx := r.Context()
			if op == "stock" || op == "pricing" || strings.HasSuffix(op, "/pricing") {
				ctx = context.WithValue(ctx, liveResponseKey{}, &standalone)
			}
			receipt, err := h.supplierRepo.SubmitSupplierEdit(ctx, supplier, a, h.applyProductChange(""))
			if err != nil {
				writeAmendmentError(w, err)
				return
			}
			if standalone.status != 0 {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(standalone.status)
				w.Write(standalone.Bytes())
				return
			}
			status := http.StatusOK
			if receipt.Status != "applied" {
				status = http.StatusAccepted
			}
			t01WriteJSON(w, status, receipt)
		}
		if r.Method == "POST" && strings.HasSuffix(op, "images") {
			stage := func(urls []string) { data, _ := json.Marshal(map[string]any{"imageUrls": urls}); queue(data) }
			h.dispatchProduct(w, r.WithContext(context.WithValue(r.Context(), stageGalleryKey{}, stage)), uploadDir)
			return
		}
		raw, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 2<<20))
		if len(raw) == 0 {
			raw = []byte("{}")
		}
		var body map[string]json.RawMessage
		if err != nil || len(r.Header.Get("Idempotency-Key")) > 100 || json.Unmarshal(raw, &body) != nil || body == nil {
			writeAmendmentError(w, repository.ErrInvalidProductDetails)
			return
		}
		// Persist the exact JSON object being validated, including integral prices.
		normalized, _ := json.Marshal(body)
		queue(normalized)
	}
}

type productResponse struct {
	bytes.Buffer
	header http.Header
	status int
}

func (p *productResponse) Header() http.Header { return p.header }

func (p *productResponse) WriteHeader(code int) { p.status = code }

func (p *productResponse) Error() string { return "product validation failed" }

func (h *SupplierHandlers) applyProductChange(admin string) repository.ApplyAmendment {
	return func(ctx context.Context, supplier string, a repository.ProductAmendment) error {
		if admin != "" {
			path := productPrefix + a.Product + "/" + a.Operation
			request := (&http.Request{Method: a.Method, URL: &url.URL{Path: path}}).WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: a.Actor, Role: "supplier"}))
			if id, ok := supplierAccess(request, h.supplierRepo, supplierPermissionForPath(a.Method, path)); !ok || id != supplier {
				return repository.ErrAmendmentStale
			}
		}
		if productAction(a.Method, a.Operation) == "" {
			return repository.ErrInvalidProductDetails
		}
		if a.Operation == "revision" {
			parts, err := a.RevisionParts()
			if err != nil {
				return err
			}
			// The parent route checks products.manage. Stock also requires
			// inventory.manage at submission and again at approval.
			for _, part := range parts {
				if part.Operation == "stock" || part.RequiresInventory() {
					req := (&http.Request{URL: &url.URL{Path: productPrefix + a.Product + "/stock"}}).WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: a.Actor, Role: "supplier"}))
					if id, ok := supplierAccess(req, h.supplierRepo, "inventory.manage"); !ok || id != supplier {
						if admin == "" {
							return errRevisionInventoryAccess
						}
						return repository.ErrAmendmentStale
					}
					break
				}
			}
			for _, part := range parts {
				if err := h.applySingleChange(ctx, supplier, part, admin); err != nil {
					return err
				}
			}
			return nil
		}
		return h.applySingleChange(ctx, supplier, a, admin)
	}
}

func (h *SupplierHandlers) applySingleChange(ctx context.Context, supplier string, a repository.ProductAmendment, admin string) error {
	if a.Operation == "gallery" || strings.HasSuffix(a.Operation, "/gallery") || strings.HasSuffix(a.Operation, "/remove") || strings.HasSuffix(a.Operation, "/add") {
		return h.supplierRepo.ApplyRevisionMedia(ctx, supplier, a)
	}
	if strings.HasSuffix(a.Operation, "/model") {
		var d repository.ModelDetails
		if json.Unmarshal(a.Changes, &d) != nil {
			return repository.ErrInvalidProductDetails
		}
		return h.supplierRepo.ApplyModelDetails(ctx, supplier, a.Product, strings.Split(a.Operation, "/")[1], d)
	}
	switch a.Operation {
	case "availability":
		var body struct {
			Active *bool `json:"isActive"`
		}
		if json.Unmarshal(a.Changes, &body) != nil || body.Active == nil {
			return repository.ErrInvalidProductDetails
		}
		return h.supplierRepo.ApplyProductAvailability(ctx, supplier, a.Product, *body.Active)
	case "details":
		var d repository.SupplierDetails
		if json.Unmarshal(a.Changes, &d) != nil {
			return repository.ErrInvalidProductDetails
		}
		return h.supplierRepo.ApplyProductDetails(ctx, supplier, a.Product, d)
	}
	if a.Method == "POST" && strings.HasSuffix(a.Operation, "images") {
		var d struct {
			URLs []string `json:"imageUrls"`
		}
		if json.Unmarshal(a.Changes, &d) != nil || len(d.URLs) == 0 {
			return repository.ErrInvalidProductDetails
		}
		var err error
		if a.Operation == "images" {
			_, err = h.supplierRepo.AddProductImages(ctx, supplier, a.Product, d.URLs)
		} else {
			_, err = h.supplierRepo.AddVariantImages(ctx, supplier, a.Product, strings.Split(a.Operation, "/")[1], d.URLs)
		}
		return err
	}
	ctx = context.WithValue(ctx, supplierIDKey, supplier)
	ctx = context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: a.Actor, Role: "supplier"})
	path := productPrefix + a.Product + "/" + a.Operation
	if a.Operation == "origin/bulk" {
		path = productPrefix + a.Operation
	}
	req := (&http.Request{Method: a.Method, URL: &url.URL{Path: path}, Body: io.NopCloser(bytes.NewReader(a.Changes)), Header: make(http.Header)}).WithContext(ctx)
	req.Header.Set("Content-Type", "application/json")
	if a.Key != "" {
		req.Header.Set("Idempotency-Key", a.Key)
	}
	result := &productResponse{status: 200, header: make(http.Header)}
	if a.Operation == "origin/bulk" {
		h.HandleBulkAssignProductOrigin(result, req)
	} else {
		h.dispatchProduct(result, req, "")
	}
	if result.status < 200 || result.status >= 300 {
		return result
	}
	if captured, ok := ctx.Value(liveResponseKey{}).(*productResponse); ok {
		*captured = *result
	}
	if result.status == 202 && admin == "" && strings.HasSuffix(a.Operation, "pricing") {
		var p struct {
			ID string `json:"requestId"`
		}
		if json.Unmarshal(result.Bytes(), &p) != nil || p.ID == "" {
			return repository.ErrApprovalTargetChanged
		}
		repository.RecordPendingEditPrice(ctx, p.ID)
	}
	if result.status == 202 && admin != "" {
		var pending struct {
			Request string `json:"requestId"`
		}
		if !strings.HasSuffix(a.Operation, "pricing") || json.Unmarshal(result.Bytes(), &pending) != nil || pending.Request == "" {
			return repository.ErrApprovalTargetChanged
		}
		_, err := h.pricingRepo.ReviewPriceIncrease(ctx, pending.Request, true, admin)
		return err
	}
	return nil
}

func writeAmendmentError(w http.ResponseWriter, err error) {
	var response *productResponse
	switch {
	case errors.Is(err, errRevisionInventoryAccess):
		t01WriteJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
	case errors.As(err, &response):
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(response.status)
		w.Write(response.Bytes())
	case errors.Is(err, sql.ErrNoRows):
		t01WriteJSON(w, 404, map[string]string{"error": "کالا یا درخواست پیدا نشد."})
	case errors.Is(err, repository.ErrModelRemoval), errors.Is(err, repository.ErrModelAddition), errors.Is(err, repository.ErrRevisionGallery), errors.Is(err, repository.ErrInvalidProductDetails), errors.Is(err, repository.ErrLastProductImage):
		t01WriteJSON(w, 400, map[string]string{"error": err.Error()})
	case errors.Is(err, repository.ErrAmendmentStale):
		t01WriteJSON(w, 409, map[string]string{"error": err.Error()})
	case errors.Is(err, repository.ErrApprovalNotPending):
		t01WriteJSON(w, 409, map[string]string{"error": "درخواست دیگری برای این تغییر ثبت شده یا بررسی این درخواست پایان یافته است."})
	default:
		writeInternalError(w, err)
	}
}
