package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
)

func handlePlatformTapin(w http.ResponseWriter, r *http.Request, repo *repository.TapinRepository, client *tapin.Client, shop, token string) {
	w.Header().Set("Cache-Control", "no-store")
	fail := func(status int, msg string) { t01WriteJSON(w, status, map[string]string{"error": msg}) }
	if repo == nil {
		fail(503, "پایگاه داده در دسترس نیست.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	managed := shop != "" || token != ""
	save := r.Method == http.MethodPut
	switch r.Method {
	case http.MethodGet:
	case http.MethodPost, http.MethodPut:
		var input struct {
			Shop  string `json:"shopId"`
			Token string `json:"token"`
		}
		d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192))
		d.DisallowUnknownFields()
		if d.Decode(&input) != nil || d.Decode(new(any)) != io.EOF {
			fail(400, "درخواست نامعتبر است.")
			return
		}
		shopInput, tokenInput := strings.TrimSpace(input.Shop), strings.TrimSpace(input.Token)
		if save || shopInput != "" || tokenInput != "" {
			if managed {
				fail(409, "تنظیمات از سرور خوانده می‌شود.")
				return
			}
			if shopInput == "" || len(shopInput) > 128 || strings.ContainsAny(shopInput, " \t\r\n") || tokenInput == "" || strings.ContainsAny(tokenInput, "\r\n") {
				fail(400, "شناسه و توکن فروشگاه را کامل وارد کنید.")
				return
			}
			shop, token = shopInput, tokenInput
		}
	default:
		writeMethodNotAllowed(w)
		return
	}
	if shop == "" && !managed {
		var err error
		shop, token, err = repo.GetPlatformPostCatalogueCredentials(ctx)
		if err != nil {
			fail(503, "خواندن تنظیمات ممکن نیست.")
			return
		}
	}
	configured := shop != "" && token != ""
	if r.Method == http.MethodGet {
		t01WriteJSON(w, 200, map[string]any{"shopId": shop, "configured": configured, "managed": managed})
		return
	}
	if !configured {
		fail(400, "اتصال هنوز تنظیم نشده است.")
		return
	}
	boxes, err := client.PostPackingBoxes(ctx, token, shop)
	if err != nil || len(boxes) == 0 {
		fail(502, "بررسی پست تاپین ناموفق بود. شناسه، توکن و دسترسی پست را بررسی کنید.")
		return
	}
	err = client.Options(ctx, token, shop)
	if err != nil && !tapin.IsServiceNotActivated(err) {
		fail(502, "وضعیت تیپاکس قابل بررسی نیست. دوباره تلاش کنید.")
		return
	}
	if save && repo.SavePlatformTapin(ctx, shop, token) != nil {
		fail(503, "ذخیره امن تنظیمات انجام نشد.")
		return
	}
	t01WriteJSON(w, 200, map[string]any{"shopId": shop, "saved": save, "tipax": err == nil, "boxes": len(boxes)})
}
