package repository

import (
	"context"
	"regexp"
	"slices"

	"github.com/drup/platform/internal/contentpolicy"
)

var (
	builderDate   = regexp.MustCompile(`^[0-9۰-۹٠-٩/:\-T.Z\s]{1,35}$`)
	dealProductID = regexp.MustCompile(`^[a-zA-Z0-9_-]{1,128}$`)
)

func validBuilderConfig(raw any, draft bool) bool {
	cfg, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	if !draft && (cfg["selectedTheme"] == nil || cfg["accentColor"] == nil) {
		return false
	}
	for key, value := range cfg {
		text, _ := value.(string)
		switch key {
		case "selectedTheme":
			if !slices.Contains([]string{"general", "digital", "fashion", "home"}, text) {
				return false
			}
		case "accentColor":
			if !contentpolicy.ValidAccentColor(text) {
				return false
			}
		case "widgets":
			toggles, ok := value.(map[string]any)
			if !ok {
				return false
			}
			for name, toggle := range toggles {
				if _, ok := toggle.(bool); !ok || !slices.Contains([]string{"heroBanner", "dealsSlider", "categoriesGrid", "storeDealsWidget", "trustBar", "contactInfo"}, name) {
					return false
				}
			}
		case "publishedAt":
			if !builderDate.MatchString(text) {
				return false
			}
		case "draftConfig":
			if draft || !validBuilderConfig(value, true) {
				return false
			}
		default:
			return false
		}
	}
	return true
}

func (r *StoreRepository) validatePanelContent(ctx context.Context, config map[string]any) error {
	if builder, ok := config["builderConfig"]; ok && !validBuilderConfig(builder, false) {
		return ErrStoreInput
	}
	if raw, ok := config["centralDealsFilter"]; ok {
		if mode, _ := raw.(string); mode != "manual" && mode != "all" && mode != "my_niches" {
			return ErrStoreInput
		}
	}
	if raw, exists := config["centralDealsProductIds"]; exists {
		ids, ok := raw.([]any)
		if !ok || len(ids) > 1000 {
			return ErrStoreInput
		}
		for _, rawID := range ids {
			if id, _ := rawID.(string); !dealProductID.MatchString(id) {
				return ErrStoreInput
			}
		}
	}
	_, hasTagline := config["tagline"]
	_, hasShort := config["shortDescription"]
	_, hasAddon := config["addonSectionTitle"]
	if !hasTagline && !hasShort && !hasAddon {
		return nil
	}
	limits, err := contentpolicy.LoadLimits(ctx, r.db)
	if err != nil {
		return err
	}
	for key, max := range map[string]int{"tagline": limits.Tagline, "shortDescription": limits.ShortDescription, "addonSectionTitle": limits.BannerTitle} {
		if value, exists := config[key]; exists {
			if text, ok := value.(string); !ok || !contentpolicy.ValidText(text, max) {
				return ErrStoreInput
			}
		}
	}
	return nil
}
