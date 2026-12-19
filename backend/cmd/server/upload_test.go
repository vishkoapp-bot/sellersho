package main

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/gen2brain/webp"
)

func TestUploadProductImage_Unauthorized(t *testing.T) {
	jwtService := auth.NewJWTService("drup_jwt_secret_key_2026_dev_secure")

	// Endpoint wrapped with RequireRoles("supplier", "admin")
	handler := RequireRoles(jwtService, "supplier", "admin")(func(w http.ResponseWriter, r *http.Request) {
		HandleProductImageUpload(w, r, t.TempDir())
	})

	req := httptest.NewRequest(http.MethodPost, "/api/v1/upload/product-image", nil)
	w := httptest.NewRecorder()

	handler(w, req)

	if w.Code != http.StatusUnauthorized {
		t.Fatalf("expected HTTP 401 Unauthorized for unauthenticated upload, got %d", w.Code)
	}
}

func TestUploadProductImage_InvalidContentMagicBytes(t *testing.T) {
	// A file with .jpg extension but containing plain text instead of JPEG magic bytes
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	part, err := w.CreateFormFile("image", "malicious_script.jpg")
	if err != nil {
		t.Fatalf("failed to create form file: %v", err)
	}
	// Write plain text content
	_, _ = part.Write([]byte("<?php echo 'malicious code'; ?> This is not a JPEG"))
	w.Close()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/upload/product-image", &b)
	req.Header.Set("Content-Type", w.FormDataContentType())

	rec := httptest.NewRecorder()
	HandleProductImageUpload(rec, req, t.TempDir())

	if rec.Code != http.StatusBadRequest {
		t.Fatalf("expected HTTP 400 Bad Request for text content with .jpg extension, got %d. Body: %s", rec.Code, rec.Body.String())
	}
}

func TestUploadProductImage_ValidJPEG(t *testing.T) {
	// Exercise the full decoder with real image data.
	var b bytes.Buffer
	w := multipart.NewWriter(&b)
	part, err := w.CreateFormFile("image", "test_camera.jpg")
	if err != nil {
		t.Fatalf("failed to create form file: %v", err)
	}
	if err := jpeg.Encode(part, image.NewRGBA(image.Rect(0, 0, 23, 12)), nil); err != nil {
		t.Fatal(err)
	}
	if err := w.Close(); err != nil {
		t.Fatal(err)
	}

	tempDir := t.TempDir()

	req := httptest.NewRequest(http.MethodPost, "/api/v1/upload/product-image", &b)
	req.Header.Set("Content-Type", w.FormDataContentType())

	rec := httptest.NewRecorder()
	HandleProductImageUpload(rec, req, tempDir)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected HTTP 200 OK for valid JPEG upload, got %d. Body: %s", rec.Code, rec.Body.String())
	}
	var data struct {
		ImageURL string `json:"imageUrl"`
		Filename string `json:"filename"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &data); err != nil || !strings.HasSuffix(data.Filename, ".webp") || data.ImageURL != "/static/uploads/products/"+data.Filename {
		t.Fatalf("unexpected result %s", rec.Body.String())
	}
	raw, err := os.ReadFile(filepath.Join(tempDir, data.Filename))
	if err != nil {
		t.Fatal(err)
	}
	img, err := webp.Decode(bytes.NewReader(raw))
	if err != nil || img.Bounds().Dx() != 23 || img.Bounds().Dy() != 12 {
		t.Fatalf("invalid WebP output: %v", err)
	}
}
