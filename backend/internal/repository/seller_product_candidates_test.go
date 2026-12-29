package repository

import (
	"encoding/json"
	"testing"

	"github.com/drup/platform/internal/pricing"
)

// A newcomer's candidate card must show the real variant margin range
// (percent + profit min-max) and the default label, never a single
// invented product-level margin (DRP-33).
func TestAggregateCandidatePricingVariableRange(t *testing.T) {
	cheap := pricing.ReferenceResolution{
		ReferenceCost: 100_000, FinalPrice: 135_000, SellerMargin: 35_000,
		MarginPercent: 35, ActiveTier: "default",
	}
	dear := pricing.ReferenceResolution{
		ReferenceCost: 200_000, FinalPrice: 240_000, SellerMargin: 40_000,
		MarginPercent: 20, ActiveTier: "variant",
	}

	got := aggregateCandidatePricing(nil, dear, true)
	got = aggregateCandidatePricing(got, cheap, true)
	if got == nil {
		t.Fatal("expected pricing")
	}
	if !got.IsVariable {
		t.Fatal("variable product must stay variable")
	}
	if got.SuggestedPrice != 135_000 || got.ReferenceCost != 100_000 || got.EstimatedMargin != 35_000 {
		t.Fatalf("headline must be the cheapest variant, got %+v", got)
	}
	if got.MarginPercentMin != 20 || got.MarginPercentMax != 35 {
		t.Fatalf("percent range = %v-%v, want 20-35", got.MarginPercentMin, got.MarginPercentMax)
	}
	if got.ProfitMin != 35_000 || got.ProfitMax != 40_000 {
		t.Fatalf("profit range = %d-%d, want 35000-40000", got.ProfitMin, got.ProfitMax)
	}
	if got.MarginIsAutomatic {
		t.Fatal("one variant has an explicit margin, so default label must drop")
	}
}

func TestAggregateCandidatePricingAutomaticAndErrors(t *testing.T) {
	unset := pricing.ReferenceResolution{
		ReferenceCost: 100_000, FinalPrice: 105_000, SellerMargin: 5_000,
		MarginPercent: 5, ActiveTier: "default",
	}
	got := aggregateCandidatePricing(nil, unset, true)
	if !got.MarginIsAutomatic || got.MarginPercentMin != 5 {
		t.Fatalf("unset margin must read as automatic with label, got %+v", got)
	}
	// Pricing errors and zero prices never fabricate a card price.
	broken := pricing.ReferenceResolution{PricingError: "no cost", FinalPrice: 999_000}
	if next := aggregateCandidatePricing(got, broken, true); next != got {
		t.Fatal("pricing error must not change the aggregate")
	}
	if next := aggregateCandidatePricing(nil, pricing.ReferenceResolution{}, false); next != nil {
		t.Fatal("empty resolution must stay unpriced")
	}
	// Simple products are not variable.
	simple := aggregateCandidatePricing(nil, unset, false)
	if simple.IsVariable {
		t.Fatal("simple product must not be marked variable")
	}
}

func TestCandidateVariantPricesKeepPairsAndHideInternalFields(t *testing.T) {
	got := addCandidateVariant(nil, "black", pricing.ReferenceResolution{ReferenceCost: 220, FinalPrice: 280, ActiveTier: "default"})
	got = addCandidateVariant(got, "unpriced", pricing.ReferenceResolution{PricingError: "invalid", FinalPrice: 900})
	got = addCandidateVariant(got, "zero", pricing.ReferenceResolution{})
	got = addCandidateVariant(got, "white", pricing.ReferenceResolution{ReferenceCost: 110, FinalPrice: 130})
	if got == nil || got.ReferenceCost != 110 || got.SuggestedPrice != 130 {
		t.Fatalf("wrong headline: %+v", got)
	}
	data, err := json.Marshal(got.VariantPrices)
	if err != nil || string(data) != `[{"variantId":"black","referenceCost":220,"finalPrice":280},{"variantId":"white","referenceCost":110,"finalPrice":130}]` {
		t.Fatalf("unexpected seller variant prices %s (%v)", data, err)
	}
}
