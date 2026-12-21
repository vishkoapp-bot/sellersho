package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
)

func TestProductPhotoUploadPreservesExactOriginal(t *testing.T) {
	root := t.TempDir()
	private := filepath.Join(root, "catalog-originals")
	static := filepath.Join(root, "static")
	products := filepath.Join(static, "uploads", "products")
	t.Setenv("CATALOG_PHOTO_DIR", private)
	upload := testPNG(t, 96, 64)

	w := httptest.NewRecorder()
	HandleProductImageUpload(w, imageRequest(t, "photo.png", upload), products)
	var result struct{ Filename, ImageURL string }
	if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &result) != nil || result.Filename == "" {
		t.Fatalf("upload failed: %d %s", w.Code, w.Body)
	}
	for _, directory := range []string{"originals", "pending"} {
		data, err := os.ReadFile(filepath.Join(private, directory, result.Filename))
		if err != nil || !bytes.Equal(data, upload) {
			t.Fatalf("%s does not hold the exact upload: %v", directory, err)
		}
	}

	files := http.StripPrefix("/static/", withCatalogDisplayImages(static, http.FileServer(http.Dir(static))))
	get := func(url string) *httptest.ResponseRecorder {
		t.Helper()
		w := httptest.NewRecorder()
		files.ServeHTTP(w, httptest.NewRequest(http.MethodGet, url, nil))
		return w
	}
	if response := get(result.ImageURL + "?display=gray"); response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("temporary preview should not be cached: %d, %v", response.Code, response.Header())
	}
	if response := get("/static/catalog-originals/originals/" + result.Filename); response.Code != http.StatusNotFound {
		t.Fatalf("raw upload exposed by the static route: %d", response.Code)
	}
	removeCatalogPhoto(products, result.Filename)
	for _, path := range []string{
		filepath.Join(private, "originals", result.Filename),
		filepath.Join(private, "pending", result.Filename),
		filepath.Join(products, result.Filename),
	} {
		if _, err := os.Stat(path); !os.IsNotExist(err) {
			t.Fatalf("rolled-back photo still exists: %v", err)
		}
	}
}
