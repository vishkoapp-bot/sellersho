package main

import (
	"testing"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/pricing"
)

func TestJoyMarketCardUsesDiscountedVariant(t *testing.T) {
	sale := int64(127600)
	variants := []domain.ProductVariant{{ID: "v", IsActive: true, InventoryMode: "tracked"}}
	prices := map[string]VariantPriceResponse{"v": {Price: sale, OriginalPrice: 319000, SalePrice: &sale, OnSale: true}}
	res := pricing.ReferenceResolution{OriginalPrice: 319000, FinalPrice: 140400}
	for id, want := range map[string]int64{"jm-377891": sale, "legacy": res.FinalPrice} {
		got := buildProductResponse(domain.Product{ID: id}, res, variants, prices)
		if got.Price != want || id == "jm-377891" && got.DiscountPercent != 60 {
			t.Fatalf("%s: price %d discount %d", id, got.Price, got.DiscountPercent)
		}
	}
}

func TestHomeGridCanOptIntoUnavailableProducts(t *testing.T) {
	if !validHomepageSetting("includeUnavailable", true) || validHomepageSetting("includeUnavailable", "true") {
		t.Fatal("includeUnavailable must be a boolean")
	}
}
