package repository

import (
	"testing"

	"github.com/drup/platform/internal/pricing"
)

// A newcomer's candidate card must show the real variant margin range
// (percent + profit min-max) and the max-default label, never a single
// invented product-level margin (DRP-33).
func TestAggregateCandidatePricingVariableRange(t *testing.T) {
	cheap := pricing.ReferenceResolution{
		ReferenceCost: 100_000, FinalPrice: 135_000, SellerMargin: 35_000,
		MarginPercent: 35, ActiveTier: "max-default",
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
	if got.MarginIsMaxDefault {
		t.Fatal("one variant has an explicit margin, so max-default label must drop")
	}
}

func TestAggregateCandidatePricingMaxDefaultAndErrors(t *testing.T) {
	unset := pricing.ReferenceResolution{
		ReferenceCost: 100_000, FinalPrice: 135_000, SellerMargin: 35_000,
		MarginPercent: 35, ActiveTier: "max-default",
	}
	got := aggregateCandidatePricing(nil, unset, true)
	if !got.MarginIsMaxDefault || got.MarginPercentMin != 35 {
		t.Fatalf("unset margin must read as maximum with label, got %+v", got)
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
