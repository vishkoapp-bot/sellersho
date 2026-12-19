package main

import (
	"context"
	"errors"
	"net/http"
	"time"

	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
)

// handleAdminTapinPostBoxes previews the provider catalogue without touching
// the local catalogue, which stores historical shipment box identifiers.
func handleAdminTapinPostBoxes(w http.ResponseWriter, r *http.Request, repo *repository.TapinRepository, client *tapin.Client, shopID, token string) {
	w.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", http.MethodGet)
		writeMethodNotAllowed(w)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if shopID == "" && token == "" && repo != nil {
		var err error
		shopID, token, err = repo.GetPlatformPostCatalogueCredentials(ctx)
		if err != nil {
			writeInternalError(w, err)
			return
		}
	}
	if shopID == "" || token == "" {
		t01WriteJSON(w, http.StatusServiceUnavailable, map[string]string{
			"error": "برای مشاهده فهرست پست تاپین، شناسه فروشگاه و توکن تاپین پلتفرم باید روی سرور تنظیم شوند.",
			"code":  "tapin_platform_not_configured",
		})
		return
	}
	boxes, err := client.PostPackingBoxes(ctx, token, shopID)
	if err != nil {
		response := map[string]any{"error": "دریافت فهرست جعبه‌ها از سرویس پست تاپین انجام نشد."}
		var providerErr *tapin.UpstreamError
		if errors.As(err, &providerErr) {
			response["providerCode"] = providerErr.Status
		}
		t01WriteJSON(w, http.StatusBadGateway, response)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]any{"success": true, "boxes": boxes})
}
