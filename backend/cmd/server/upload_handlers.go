package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"image"
	"image/jpeg"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/gen2brain/webp"
	"github.com/google/uuid"
	"golang.org/x/image/draw"
)

const (
	maxUploadBytes  = 5 << 20
	maxSourcePixels = 16_000_000
	maxUploadEdge   = 2560
)

var (
	errInvalidUpload = errors.New("تصویر معتبر JPG، PNG یا WebP تا ۵ مگابایت و ۱۶ مگاپیکسل انتخاب کنید.")
	// Limit decoded buffers and the CPU-heavy encoder independently from
	// concurrent multipart requests. Galleries process one file at a time.
	imageConversionSlot = make(chan struct{}, 1)
)

func HandleProductImageUpload(w http.ResponseWriter, r *http.Request, uploadDir string) {
	handlePublicImageUpload(w, r, uploadDir, "products")
}

func storeMediaPrefix(storeID string) string {
	digest := sha256.Sum256([]byte(storeID))
	return hex.EncodeToString(digest[:12]) + "_"
}

func handleSellerStoreImageUpload(w http.ResponseWriter, r *http.Request, db *sql.DB, productDir string) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	userID := t01ClaimsUserID(r)
	if userID == "" {
		t01WriteJSON(w, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
		return
	}
	if strings.TrimSpace(r.URL.Query().Get("slug")) == "" && strings.TrimSpace(r.URL.Query().Get("storeId")) == "" {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "فروشگاه را انتخاب کنید."})
		return
	}
	storeID, ok := t01SellerStoreID(w, r, db, userID)
	if !ok {
		return
	}
	dir := ""
	if productDir != "" {
		dir = filepath.Join(filepath.Dir(filepath.Clean(productDir)), "stores")
	}
	handleImageUpload(w, r, dir, "stores", storeMediaPrefix(storeID))
}

func handlePublicImageUpload(w http.ResponseWriter, r *http.Request, uploadDir, collection string) {
	handleImageUpload(w, r, uploadDir, collection, "")
}

func handleImageUpload(w http.ResponseWriter, r *http.Request, uploadDir, collection, prefix string) {
	if !t01MethodOnly(w, r, http.MethodPost) {
		return
	}
	if uploadDir == "" {
		uploadDir = filepath.Join("static", "uploads", collection)
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxUploadBytes+(128<<10))
	if err := r.ParseMultipartForm(maxUploadBytes); err != nil {
		writeUploadError(w, errInvalidUpload)
		return
	}
	defer r.MultipartForm.RemoveAll()
	files := r.MultipartForm.File["image"]
	if len(files) != 1 || len(r.MultipartForm.File) != 1 {
		writeUploadError(w, errInvalidUpload)
		return
	}
	data, err := convertUpload(r.Context(), files[0])
	if err != nil {
		writeUploadError(w, err)
		return
	}
	var name string
	if collection == "products" {
		name, err = storeCatalogPhoto(uploadDir, data, files[0])
	} else {
		name, err = storeWebP(uploadDir, prefix, data)
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]any{
		"success": true, "imageUrl": "/static/uploads/" + collection + "/" + name, "filename": name,
	})
}

func writeUploadError(w http.ResponseWriter, err error) {
	if errors.Is(err, errInvalidUpload) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": errInvalidUpload.Error()})
		return
	}
	writeInternalError(w, err)
}

func storeWebP(dir, prefix string, data []byte) (string, error) {
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", err
	}
	name := prefix + uuid.NewString() + ".webp"
	path := filepath.Join(dir, name)
	dst, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0644)
	if err != nil {
		return "", err
	}
	_, writeErr := dst.Write(data)
	if err := errors.Join(writeErr, dst.Close()); err != nil {
		_ = os.Remove(path)
		return "", err
	}
	return name, nil
}

// Use the same libwebp implementation for both reading and encoding. The
// gallery accepts still images only. Check the VP8X animation flag before
// decoding so a frame count can never multiply the per-image pixel budget.
func inspectStaticWebP(src io.Reader) (image.Config, error) {
	var h [21]byte
	if _, err := io.ReadFull(src, h[:]); err != nil || string(h[:4]) != "RIFF" || string(h[8:12]) != "WEBP" {
		return image.Config{}, errInvalidUpload
	}
	switch string(h[12:16]) {
	case "VP8 ", "VP8L":
	case "VP8X":
		if binary.LittleEndian.Uint32(h[16:20]) != 10 || h[20]&0x02 != 0 {
			return image.Config{}, errInvalidUpload
		}
	default:
		return image.Config{}, errInvalidUpload
	}
	return webp.DecodeConfig(io.MultiReader(bytes.NewReader(h[:]), src))
}

// Decode the actual content with the decoder for the claimed extension.
// Checking dimensions before decoding prevents small compressed images from
// forcing huge allocations. Re-encoding drops appended data and metadata.
func convertUpload(ctx context.Context, file *multipart.FileHeader) ([]byte, error) {
	if file.Size <= 0 || file.Size > maxUploadBytes {
		return nil, errInvalidUpload
	}
	var inspect func(io.Reader) (image.Config, error)
	var decode func(io.Reader) (image.Image, error)
	switch strings.ToLower(filepath.Ext(file.Filename)) {
	case ".jpg", ".jpeg":
		inspect, decode = jpeg.DecodeConfig, jpeg.Decode
	case ".png":
		inspect, decode = png.DecodeConfig, png.Decode
	case ".webp":
		inspect, decode = inspectStaticWebP, webp.Decode
	default:
		return nil, errInvalidUpload
	}
	select {
	case imageConversionSlot <- struct{}{}:
		defer func() { <-imageConversionSlot }()
	case <-ctx.Done():
		return nil, ctx.Err()
	}
	src, err := file.Open()
	if err != nil {
		return nil, err
	}
	defer src.Close()
	cfg, err := inspect(src)
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 16383 || cfg.Height > 16383 || cfg.Width*cfg.Height > maxSourcePixels {
		return nil, errInvalidUpload
	}
	if _, err := src.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	img, err := decode(src)
	if err != nil || img == nil || img.Bounds().Dx() != cfg.Width || img.Bounds().Dy() != cfg.Height {
		return nil, errInvalidUpload
	}
	if edge := max(cfg.Width, cfg.Height); edge > maxUploadEdge {
		scaled := image.NewNRGBA(image.Rect(0, 0, max(1, cfg.Width*maxUploadEdge/edge), max(1, cfg.Height*maxUploadEdge/edge)))
		draw.ApproxBiLinear.Scale(scaled, scaled.Bounds(), img, img.Bounds(), draw.Src, nil)
		img = scaled
	}
	var out bytes.Buffer
	if err := webp.Encode(&out, img, webp.Options{Quality: 85, Method: 3}); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}
