package repository

import (
	"context"
	"testing"
)

func TestPanelContentRejectsBuilderCodeAndArbitraryTargets(t *testing.T) {
	r := &StoreRepository{}
	good := map[string]any{
		"builderConfig": map[string]any{
			"selectedTheme": "fashion", "accentColor": "#123456",
			"widgets":     map[string]any{"heroBanner": true},
			"draftConfig": map[string]any{"selectedTheme": "general"},
		},
		"centralDealsFilter": "manual", "centralDealsProductIds": []any{"p-1"},
	}
	if err := r.validatePanelContent(context.Background(), good); err != nil {
		t.Fatal(err)
	}
	for _, cfg := range []map[string]any{
		{"builderConfig": map[string]any{"selectedTheme": "fashion", "accentColor": "#123456", "css": "body{}"}},
		{"builderConfig": map[string]any{"selectedTheme": "fashion", "accentColor": "#123456", "draftConfig": map[string]any{"phone": "09121111111"}}},
		{"builderConfig": map[string]any{"selectedTheme": "fashion", "accentColor": "#123456", "widgets": map[string]any{"html": true}}},
		{"builderConfig": map[string]any{"selectedTheme": "fashion", "accentColor": "url(//external)"}},
		{"centralDealsFilter": "https://external"},
		{"centralDealsProductIds": []any{"//invalid"}},
		{"centralDealsProductIds": []any{123}},
	} {
		if err := r.validatePanelContent(context.Background(), cfg); err != ErrStoreInput {
			t.Errorf("unsafe content accepted: %v", cfg)
		}
	}
}
