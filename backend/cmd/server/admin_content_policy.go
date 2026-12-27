package main

import (
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/drup/platform/internal/contentpolicy"
)

func validCentralDestination(raw string) bool {
	switch raw {
	case "", "/", "#products-section", "/catalog", "/categories", "/about", "/faq", "/terms", "/privacy", "/license":
		return true
	}
	if id, ok := strings.CutPrefix(raw, "/product/"); ok {
		return templateProductID.MatchString(id)
	}
	for _, prefix := range []string{"/?category=", "/catalog?category="} {
		if encoded, ok := strings.CutPrefix(raw, prefix); ok {
			slug, err := url.QueryUnescape(encoded)
			return err == nil && len(raw) <= 500 && templateSlug.MatchString(slug)
		}
	}
	return false
}

func validHomepageSetting(key string, raw any) bool {
	text, _ := raw.(string)
	switch key {
	case "productIds", "storeIds", "bannerIds":
		ids, ok := raw.([]any)
		if !ok || len(ids) == 0 || len(ids) > 24 {
			return false
		}
		seen := make(map[string]bool, len(ids))
		for _, rawID := range ids {
			id, _ := rawID.(string)
			if len(id) > 50 || !templateProductID.MatchString(id) || seen[id] {
				return false
			}
			seen[id] = true
		}
		return true
	case "includeUnavailable":
		_, ok := raw.(bool)
		return ok
	case "categorySlug":
		return templateSlug.MatchString(text)
	case "limit", "offset", "index":
		n, ok := raw.(float64)
		return ok && n == float64(int(n)) && n >= 0 && n <= 999 && (key != "limit" || n >= 1 && n <= 50)
	case "layout":
		return text == "double" || text == "triple" || text == "quad"
	case "productLayout":
		return text == "grid" || text == "carousel"
	case "surface":
		return text == "tinted"
	case "storeLayout":
		return text == "rail"
	case "bannerLayout":
		return text == "wide"
	default:
		return false
	}
}

// Keep supported settings when a previously saved section contains extra
// fields. Newly submitted documents must pass the complete schema.
func cleanHomepageConfig(raw json.RawMessage) (json.RawMessage, bool) {
	if len(raw) == 0 || string(raw) == "null" {
		return json.RawMessage("{}"), true
	}
	var config map[string]any
	if json.Unmarshal(raw, &config) != nil || config == nil {
		return json.RawMessage("{}"), false
	}
	valid := true
	for key, value := range config {
		if !validHomepageSetting(key, value) {
			delete(config, key)
			valid = false
		}
	}
	if valid {
		return raw, true
	}
	clean, _ := json.Marshal(config)
	return clean, false
}

func validateHomepageContent(w http.ResponseWriter, r *http.Request, db contentpolicy.Querier, kind string, title *string, raw json.RawMessage) bool {
	switch kind {
	case "", "secondary_slider", "product_carousel", "tile_grid", "promo_banner", "store_carousel", "suppliers_showcase", "product_grid", "trust_features":
	default:
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "نوع بخش معتبر نیست."})
		return false
	}
	if _, ok := cleanHomepageConfig(raw); !ok {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "تنظیمات یا فهرست موارد انتخاب‌شده معتبر نیست."})
		return false
	}
	if title == nil || *title == "" {
		return true
	}
	limits, err := contentpolicy.LoadLimits(r.Context(), db)
	if err != nil {
		writeInternalError(w, err)
		return false
	}
	if !contentpolicy.ValidText(*title, limits.BannerTitle) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "طول یا محتوای عنوان بخش معتبر نیست."})
		return false
	}
	return true
}

// Only fields with a corresponding control in the CMS can be changed.
// Legacy keys are left untouched when another setting changes.
func validSiteContentPatch(flat map[string]string, limits contentpolicy.Limits) bool {
	if len(flat) == 0 {
		return false
	}
	for key, value := range flat {
		if name, ok := strings.CutPrefix(key, contentpolicy.LimitsPrefix); ok && !limits.Set(name, value) {
			return false
		}
	}
	for key, value := range flat {
		switch {
		case strings.HasPrefix(key, contentpolicy.LimitsPrefix):
			continue
		case key == "footer.phone" || key == "footer.email":
			if !contentpolicy.PlainText(value, 200) || strings.Contains(value, "://") {
				return false
			}
		case key == "footer.about_text":
			if !contentpolicy.ValidText(value, limits.LongDescription) {
				return false
			}
		case key == "footer.copyright":
			if !contentpolicy.ValidText(value, limits.ShortDescription) {
				return false
			}
		case strings.HasPrefix(key, "footer.link_"):
			if !templateProductID.MatchString(strings.TrimPrefix(key, "footer.link_")) || !contentpolicy.ValidText(value, limits.BannerTitle) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func validStaticContent(key, body string, limits contentpolicy.Limits) bool {
	if key != "faq" {
		return contentpolicy.PlainText(body, limits.LongDescription)
	}
	var items []map[string]string
	if json.Unmarshal([]byte(body), &items) != nil || items == nil || len(items) > 100 {
		return false
	}
	for _, item := range items {
		if len(item) != 2 || strings.TrimSpace(item["q"]) == "" || strings.TrimSpace(item["a"]) == "" ||
			!contentpolicy.ValidText(item["q"], limits.ShortDescription) || !contentpolicy.ValidText(item["a"], limits.LongDescription) {
			return false
		}
	}
	return true
}

func validateStaticPage(w http.ResponseWriter, r *http.Request, db contentpolicy.Querier, key string, title, body *string) bool {
	limits, err := contentpolicy.LoadLimits(r.Context(), db)
	if err != nil {
		writeInternalError(w, err)
		return false
	}
	if !templateProductID.MatchString(key) ||
		(title != nil && (strings.TrimSpace(*title) == "" || !contentpolicy.ValidText(*title, limits.BannerTitle))) ||
		(body != nil && !validStaticContent(key, *body, limits)) {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "قالب یا طول متن صفحه معتبر نیست. متن ساده و بدون کد وارد کنید."})
		return false
	}
	return true
}

// Allow administrators to edit timing/text on pre-existing imported banners.
// A new image or any replacement must be a WebP from the banner uploader.
func validImportedBannerImage(raw string) bool {
	if raw == "" || strings.ContainsAny(raw, "\\\r\n\t") || strings.HasPrefix(raw, "//") {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.User != nil {
		return false
	}
	if strings.HasPrefix(raw, "/") {
		return u.Host == "" && !strings.Contains(u.Path, "..") && !strings.HasPrefix(u.Path, "//") && !strings.Contains(u.Path, "\\")
	}
	return (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != ""
}
