package main

import (
	"errors"
	"github.com/drup/platform/internal/repository"
	"io"
	"net/http"
	"net/url"
	"strings"
	"unicode/utf8"
)

const maxBrandDocument = 5 << 20

func parseBrand(r *http.Request) (repository.BrandRequest, error) {
	invalid := errors.New("نام، نوع برند و نسبت خود را مشخص کنید.")
	b := repository.BrandRequest{Name: strings.TrimSpace(r.PostFormValue("name")), Origin: r.PostFormValue("origin"), Relation: r.PostFormValue("relation"), Description: strings.TrimSpace(r.PostFormValue("description")), Website: strings.TrimSpace(r.PostFormValue("website"))}
	if strings.Trim(b.Name, " ‌‍ـ") == "" || utf8.RuneCountInString(b.Name) > 100 || b.Origin != "iran" && b.Origin != "foreign" || b.Relation != "owner" && b.Relation != "agent" && b.Relation != "public" {
		return b, invalid
	}
	if len(b.Website) > 1000 || utf8.RuneCountInString(b.Description) > 2000 || (b.Origin == "foreign" || b.Relation == "public") && b.Description == "" {
		return b, errors.New("اطلاعات مرجع برند را وارد کنید.")
	}
	if b.Origin == "foreign" || b.Website != "" {
		u, err := url.ParseRequestURI(b.Website)
		if err != nil || u.Hostname() == "" || u.User != nil || u.Scheme != "https" && u.Scheme != "http" {
			return b, errors.New("نشانی کامل سایت برند را وارد کنید.")
		}
	}
	if b.Relation == "public" {
		b.Shared = true
		return b, nil
	}
	share := r.PostFormValue("shared")
	if share != "true" && share != "false" {
		return b, errors.New("اجازهٔ استفادهٔ سایر تأمین‌کنندگان را مشخص کنید.")
	}
	b.Shared = share == "true"
	f, _, err := r.FormFile("document")
	if err != nil {
		return b, errors.New("مدرک مالکیت یا نمایندگی را پیوست کنید.")
	}
	defer f.Close()
	b.Document, err = io.ReadAll(io.LimitReader(f, maxBrandDocument+1))
	b.DocumentType = http.DetectContentType(b.Document)
	if err != nil || len(b.Document) > maxBrandDocument || b.DocumentType != "image/jpeg" && b.DocumentType != "image/png" && b.DocumentType != "application/pdf" {
		return b, errors.New("مدرک باید فایل PDF، JPG یا PNG حداکثر ۵ مگابایتی باشد.")
	}
	return b, nil
}
func (h *SupplierHandlers) handleBrands(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	supplier, ok := supplierLiveParitySupplierID(w, r, h)
	if !ok {
		return
	}
	if r.Method == http.MethodGet {
		list, err := h.supplierRepo.BrandOptions(r.Context(), supplier)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, 200, list)
		return
	}
	if !t01MethodOnly(w, r, http.MethodPost) {
		return
	}
	w.Header().Set("Content-Type", "application/json")
	r.Body = http.MaxBytesReader(w, r.Body, maxBrandDocument+65536)
	if err := r.ParseMultipartForm(maxBrandDocument + 65536); err != nil {
		t01WriteJSON(w, 400, map[string]string{"error": "فرم معتبر نیست یا حجم مدرک بیش از ۵ مگابایت است."})
		return
	}
	defer r.MultipartForm.RemoveAll()
	b, err := parseBrand(r)
	if err != nil {
		t01WriteJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	id, err := h.supplierRepo.RequestBrand(r.Context(), supplier, b)
	if errors.Is(err, repository.ErrBrandTaken) {
		t01WriteJSON(w, 409, map[string]string{"error": err.Error()})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, 201, map[string]string{"id": id, "status": "pending"})
}

func serveBrandDocument(w http.ResponseWriter, r *http.Request, repo *repository.AdminRepository, id string) {
	w.Header().Set("Cache-Control", "private, no-store")
	if !canPublishProduct(r) {
		http.Error(w, "Forbidden", 403)
		return
	}
	mime, content, err := repo.BrandDocument(r.Context(), id)
	ext := map[string]string{"image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf"}[mime]
	if err != nil || ext == "" {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Disposition", "attachment; filename=brand-document."+ext)
	w.Header().Set("X-Content-Type-Options", "nosniff")
	w.Header().Set("Content-Type", mime)
	w.Write(content)
}
