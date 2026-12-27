package main

import (
	"testing"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/pricing"
)

func TestJoyMarketCardUsesDiscountedVariant(t *testing.T) {
	sale := int64(101400)
	variants := []domain.ProductVariant{{ID: "v", IsActive: true, InventoryMode: "tracked"}}
	prices := map[string]VariantPriceResponse{"v": {Price: sale, OriginalPrice: 169000, SalePrice: &sale, OnSale: true}}
	res := pricing.ReferenceResolution{OriginalPrice: 169000, FinalPrice: 111500}
	for id, want := range map[string]int64{"jm-377891": sale, "legacy": res.FinalPrice} {
		got := buildProductResponse(domain.Product{ID: id}, res, variants, prices)
		if got.Price != want || id == "jm-377891" && got.DiscountPercent != 40 {
			t.Fatalf("%s: price %d discount %d", id, got.Price, got.DiscountPercent)
		}
	}
}
