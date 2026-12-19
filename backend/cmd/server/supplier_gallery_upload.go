package main

import (
	"database/sql"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"

	"github.com/drup/platform/internal/repository"
)

func (h *SupplierHandlers) uploadSupplierGallery(w http.ResponseWriter, r *http.Request, uploadDir, supplierID, productID, variantID string) {
	if uploadDir == "" {
		uploadDir = "./static/uploads/products"
	}
	r.Body = http.MaxBytesReader(w, r.Body, 48*1024*1024)
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		http.Error(w, `{"error":"خطا در پردازش فرم یا حجم بیش از حد مجاز"}`, http.StatusBadRequest)
		return
	}
	defer r.MultipartForm.RemoveAll()
	files := r.MultipartForm.File["images"]
	if len(files) == 0 {
		http.Error(w, `{"error":"فایل تصویر یافت نشد"}`, http.StatusBadRequest)
		return
	}

	// Validate and re-encode every item before any gallery file is visible.
	if len(files) > 8 || variantID != "" && len(files) > 4 {
		writeUploadError(w, errInvalidUpload)
		return
	}
	ctx := r.Context()
	encoded := make([][]byte, len(files))
	for i, file := range files {
		data, err := convertUpload(ctx, file)
		if err != nil {
			writeUploadError(w, err)
			return
		}
		encoded[i] = data
	}
	var checkErr error
	if variantID == "" {
		checkErr = h.supplierRepo.CheckProductGalleryRoom(ctx, supplierID, productID, len(files))
	} else {
		checkErr = h.supplierRepo.CheckVariantGalleryRoom(ctx, supplierID, productID, variantID, len(files))
	}
	if checkErr != nil {
		if !writeSupplierGalleryRejection(w, checkErr, variantID != "") {
			writeInternalError(w, checkErr)
		}
		return
	}
	paths := make([]string, 0, len(files))
	urls := make([]string, 0, len(files))
	keepFiles := false
	defer func() {
		if !keepFiles {
			for _, path := range paths {
				_ = os.Remove(path)
			}
		}
	}()
	for _, data := range encoded {
		name, err := storeWebP(uploadDir, "", data)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		paths = append(paths, filepath.Join(uploadDir, name))
		urls = append(urls, "/static/uploads/products/"+name)
	}

	// Keep the candidate files on ambiguous DB errors, such as a lost commit
	// response. The gallery repository reports known pre-commit rejections
	// separately so the request can remove those unreferenced files.
	keepFiles = true
	var list []repository.SupplierProductImage
	var err error
	if variantID == "" {
		list, err = h.supplierRepo.AddProductImages(ctx, supplierID, productID, urls)
	} else {
		list, err = h.supplierRepo.AddVariantImages(ctx, supplierID, productID, variantID, urls)
	}
	if err != nil {
		if writeSupplierGalleryRejection(w, err, variantID != "") {
			keepFiles = false
		} else {
			writeInternalError(w, err)
		}
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{"images": list})
}

func writeSupplierGalleryRejection(w http.ResponseWriter, err error, variant bool) bool {
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if variant {
			http.Error(w, `{"error":"variant not found"}`, http.StatusNotFound)
		} else {
			http.Error(w, `{"error":"product not found"}`, http.StatusNotFound)
		}
	case errors.Is(err, repository.ErrGalleryFull):
		http.Error(w, `{"error":"حداکثر ۸ تصویر برای هر محصول مجاز است."}`, http.StatusBadRequest)
	case errors.Is(err, repository.ErrVariantGalleryFull):
		http.Error(w, `{"error":"حداکثر ۴ تصویر برای هر تنوع مجاز است."}`, http.StatusBadRequest)
	default:
		return false
	}
	return true
}
