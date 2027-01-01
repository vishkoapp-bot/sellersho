package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"regexp"
	"slices"
	"strings"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/google/uuid"
)

var (
	templateCoordinate = regexp.MustCompile("^(100|[1-9]?[0-9])$")
	templateProductID  = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
	templateSlug       = regexp.MustCompile(`^[\p{L}\p{N}\p{M}\x{200c}_-]{1,150}$`)
	templateSection    = regexp.MustCompile(`^(?:announcement|hero|heroSlides|categoryRail|categoryRails|categories|categoryTiles|banners|deals|timedDeals|brands|featured|bestsellers|trustStrip|discounted|about|topRated|promo|lookbook|categoryGrid|collections|campaign|testimonials|faq|products|allProducts|newsletter)$`)
)

// A single positive schema protects both template write routes, the public
// response, and the seller's inactive profiles. A write with any invalid
// field fails as a whole. A read drops only that field from older documents.
type templatePolicy struct {
	limits  contentpolicy.Limits
	storeID string
	scope   func(kind, value string) bool
	invalid bool
}

func (p *templatePolicy) validLink(target string) bool {
	switch target {
	case "", "page:home", "page:products", "page:about",
		"#products", "#about", "#faq", "#deals", "#timedDeals", "#campaign", "#categoryRail",
		"#featured", "#bestsellers", "#topRated", "#discounted", "#hero", "#banners", "#lookbook":
		return true
	}
	kind, id, found := strings.Cut(target, ":")
	if !found {
		return false
	}
	switch kind {
	case "product":
		if !templateProductID.MatchString(id) {
			return false
		}
	case "category":
		if id == "all" || !templateSlug.MatchString(id) {
			return false
		}
	default:
		return false
	}
	return p.scope == nil || p.scope(kind, id)
}

func (p *templatePolicy) validImage(value string) bool {
	switch value {
	case "", "/templates/fashion/hero.webp", "/templates/fashion/categories.webp", "/templates/fashion/knitwear.webp",
		"/templates/tech/hero.webp", "/templates/tech/mobile.webp", "/templates/tech/headset.webp",
		"/templates/tech/keyboard.webp", "/templates/tech/about.webp", "/templates/tech/login.webp",
		"/templates/modern/hero.webp", "/templates/modern/mobile.webp", "/templates/modern/glasses.webp",
		"/templates/modern/travel.webp", "/templates/modern/about.webp", "/templates/modern/look.webp":
		return true
	}
	if !contentpolicy.UploadPath(value, "stores") || p.storeID == "" {
		return false
	}
	name, ok := strings.CutPrefix(value, "/static/uploads/stores/"+storeMediaPrefix(p.storeID))
	return ok && len(name) == 41 && uuid.Validate(strings.TrimSuffix(name, ".webp")) == nil
}

func (p *templatePolicy) field(key string, value any) bool {
	text, isText := value.(string)
	switch key {
	case "storyHeading", "faqTitle", "reviewsTitle", "footerTitle", "timedTitle", "heroTitle", "categoriesTitle", "collectionsTitle", "lookbookTitle", "brandsTitle", "productsTitle", "dealsTitle",
		"discountedTitle", "featuredTitle", "bestSellersTitle", "topRatedTitle", "title", "label", "name":
		return isText && contentpolicy.ValidText(text, p.limits.BannerTitle)
	case "storyCaption", "heroSubtitle", "lookbookSubtitle", "subtitle":
		return isText && contentpolicy.ValidText(text, p.limits.BannerSubtitle)
	case "announcementText":
		return isText && contentpolicy.ValidText(text, p.limits.Announcement)
	case "heroCtaText":
		return isText && contentpolicy.ValidText(text, p.limits.Button)
	case "heroCtaLink", "announcementLink", "lookbookLink", "link", "collectionLink":
		return isText && p.validLink(text)
	case "slug":
		return isText && p.validLink("category:"+text)
	case "heroMobileImage", "mobileImage", "storyPhoto", "loginPhoto", "heroImage", "lookbookImage", "image":
		return isText && p.validImage(text)
	case "logo":
		// The bundled fashion images can fill a template slot, but branding
		// must be an upload belonging to this store or an explicit removal.
		return isText && (text == "" || contentpolicy.UploadPath(text, "stores") && p.validImage(text))
	case "x", "y":
		return isText && templateCoordinate.MatchString(text)
	case "heroAutoplay", "showSearch", "showRelated", "showCartOffers", "showMenuImage", "showGuide":
		_, ok := value.(bool)
		return ok
	case "heroIntervalSeconds":
		n, ok := value.(float64)
		return ok && (n == 1 || n == 2 || n == 3 || n == 5)
	case "categoriesCount", "dealsCount", "discountedCount", "featuredCount", "bestsellersCount", "topRatedCount":
		n, ok := value.(float64)
		return ok && n >= 1 && n <= 50 && n == float64(int(n)) && (key != "categoriesCount" || n <= 12)
	}
	return false
}

var templateItemKeys = map[string][]string{
	"pins":              {"link", "x", "y"},
	"picks":             {"link"},
	"heroSlides":        {"image", "mobileImage", "title", "subtitle", "link"},
	"banners":           {"image", "title", "link"},
	"categoryOverrides": {"slug", "label", "name", "image", "collectionLink"},
}

func (p *templatePolicy) items(key string, raw any, allowed []string) []map[string]string {
	items, ok := raw.([]any)
	out := []map[string]string{}
	if !ok || len(items) > 12 {
		p.invalid = true
		items = items[:min(len(items), 12)]
	}
	for _, item := range items {
		fields, ok := item.(map[string]any)
		if !ok {
			p.invalid = true
			continue
		}
		kept := map[string]string{}
		for k, value := range fields {
			if !slices.Contains(allowed, k) || !p.field(k, value) {
				p.invalid = true
				continue
			}
			kept[k] = value.(string)
		}
		if (key == "categoryOverrides" && kept["slug"] == "") ||
			((key == "pins" || key == "picks") && !strings.HasPrefix(kept["link"], "product:")) ||
			(key == "pins" && (kept["x"] == "" || kept["y"] == "")) {
			p.invalid = true
			continue
		}
		if len(kept) > 0 {
			out = append(out, kept)
		}
	}
	return out
}

func (p *templatePolicy) custom(raw any) map[string]any {
	out := map[string]any{}
	fields, ok := raw.(map[string]any)
	if !ok {
		p.invalid = true
	}
	for key, value := range fields {
		if allowed, exists := templateItemKeys[key]; exists {
			out[key] = p.items(key, value, allowed)
			continue
		}
		switch key {
		case "x", "y", "mobileImage", "image", "title", "subtitle", "name", "label", "slug", "link", "collectionLink":
			p.invalid = true
		default:
			if p.field(key, value) {
				out[key] = value
			} else {
				p.invalid = true
			}
		}
	}
	return out
}

func (p *templatePolicy) sections(raw any, templateID string) any {
	if dict, ok := raw.(map[string]any); ok {
		filtered := map[string]json.RawMessage{}
		for key, value := range dict {
			if _, ok := value.(bool); !ok || !templateSection.MatchString(key) {
				p.invalid = true
				continue
			}
			filtered[key], _ = json.Marshal(value)
		}
		if normalized, known := team05NormalizeTemplateSectionsDict(filtered, templateID); known {
			return normalized
		}
		return filtered
	}
	entries, ok := raw.([]any)
	if !ok || len(entries) > 32 {
		p.invalid = true
		entries = entries[:min(len(entries), 32)]
	}
	out := []team05TemplateSectionEntry{}
	seen := map[string]bool{}
	for _, entry := range entries {
		fields, _ := entry.(map[string]any)
		key, _ := fields["key"].(string)
		if key == "" {
			key, _ = fields["id"].(string)
		}
		key = team05CanonicalSectionKey(key)
		if !templateSection.MatchString(key) || seen[key] {
			p.invalid = true
			continue
		}
		seen[key] = true
		enabled := true
		for k, v := range fields {
			switch k {
			case "key", "id":
				if id, ok := v.(string); !ok || team05CanonicalSectionKey(id) != key {
					p.invalid = true
				}
			case "enabled", "toggleable", "orderable", "defaultEnabled", "selfHidesWhenEmpty":
				if toggle, ok := v.(bool); !ok {
					p.invalid = true
				} else if k == "enabled" {
					enabled = toggle
				}
			case "label":
				if label, ok := v.(string); !ok || !contentpolicy.ValidText(label, 200) {
					p.invalid = true
				}
			default:
				p.invalid = true
			}
		}
		out = append(out, team05TemplateSectionEntry{Key: key, Enabled: enabled})
	}
	return out
}

func (p *templatePolicy) document(fields map[string]any, templateID string, profiles bool) map[string]any {
	out := map[string]any{}
	for key, value := range fields {
		switch key {
		case "accentColor":
			if color, ok := value.(string); ok && (color == "" || contentpolicy.ValidAccentColor(color)) {
				out[key] = color
			} else {
				p.invalid = true
			}
		case "sections":
			out[key] = p.sections(value, templateID)
		case "custom":
			out[key] = p.custom(value)
		case "templateProfiles":
			entries, ok := value.(map[string]any)
			if !profiles || !ok {
				p.invalid = true
				continue
			}
			kept := map[string]any{}
			for id, entry := range entries {
				fields, ok := entry.(map[string]any)
				if _, known := team05TemplateBlueprintSections[id]; !known || !ok {
					p.invalid = true
					continue
				}
				kept[id] = p.document(fields, id, false)
			}
			out[key] = kept
		default:
			p.invalid = true
		}
	}
	return out
}

func (p *templatePolicy) clean(raw json.RawMessage, templateID string, profiles bool) json.RawMessage {
	if len(raw) == 0 {
		return json.RawMessage(`{}`)
	}
	var fields map[string]any
	if len(raw) > 256<<10 || json.Unmarshal(raw, &fields) != nil || fields == nil {
		p.invalid = true
		return json.RawMessage(`{}`)
	}
	data, _ := json.Marshal(p.document(fields, templateID, profiles))
	return data
}

func sellerTemplateConfig(w http.ResponseWriter, r *http.Request, db *sql.DB, storeID, templateID string, raw json.RawMessage, strict bool) (json.RawMessage, bool) {
	policy := templatePolicy{limits: contentpolicy.MaxLimits(), storeID: storeID}
	if strict {
		limits, err := contentpolicy.LoadLimits(r.Context(), db)
		if err != nil {
			writeInternalError(w, err)
			return nil, false
		}
		policy.limits = limits
	}
	// Most templates have no catalog links. Resolve all references, including
	// those in inactive profiles, in one query only if a link needs checking.
	var targets map[string]bool
	var lookupErr error
	policy.scope = func(kind, id string) bool {
		if targets == nil {
			targets = map[string]bool{}
			rows, err := db.QueryContext(r.Context(), `SELECT p.id, COALESCE(p.category_slug,'')
				FROM store_products sp JOIN products p ON p.id=sp.product_id
				WHERE sp.store_id=$1 AND p.is_active AND NOT EXISTS
				(SELECT 1 FROM suppliers s WHERE s.id=p.supplier_id AND s.approval_status='suspended')`, storeID)
			if err != nil {
				lookupErr = err
				return false
			}
			defer rows.Close()
			for rows.Next() {
				var product, category string
				if err := rows.Scan(&product, &category); err != nil {
					lookupErr = err
					return false
				}
				targets["product:"+product] = true
				targets["category:"+category] = true
			}
			lookupErr = rows.Err()
		}
		return targets[kind+":"+id]
	}
	result := policy.clean(raw, templateID, true)
	if lookupErr != nil {
		writeInternalError(w, lookupErr)
		return nil, false
	}
	if strict && policy.invalid {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "متن، تصویر یا مقصد یکی از بخش‌های قالب معتبر نیست. فقط تصویر بارگذاری‌شده و مقصدهای همین فروشگاه مجاز است."})
		return nil, false
	}
	return result, true
}
