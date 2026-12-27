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

func TestJoyMarketOnlyApprovedBatchCanOrderWithoutStock(t *testing.T) {
	number, cost := int64(10031768), int64(500)
	p := domain.Product{ID: "jm-63723", Slug: "joymarket-63723", SpnNumber: &number, SupplierID: "sup-joymarket", SupplierBaseCost: cost, FulfillmentMethod: "warehouse", IsActive: true}
	v := domain.ProductVariant{ID: "sku", IsActive: true, InventoryMode: "tracked", SupplierBaseCost: &cost}
	check := func(want bool) {
		t.Helper()
		got := buildProductResponse(p, pricing.ReferenceResolution{}, []domain.ProductVariant{v}, map[string]VariantPriceResponse{"sku": {Price: 600}})
		if len(got.Variants) != 1 || got.Variants[0].OnDemand != want || got.Stock != 0 || got.Variants[0].Stock != 0 {
			t.Fatalf("unexpected availability: %+v", got.Variants)
		}
	}
	check(true)
	p.SupplierID = "other"
	check(false)
	p.SupplierID = ""
	check(true)
	number = 10031991
	check(false)
	number = 10031768
	v.IsActive = false
	check(false)
	v.IsActive = true
	cost = 0
	check(false)
}
