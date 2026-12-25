package main

import (
	"testing"

	"github.com/drup/platform/internal/tapin"
)

func TestSelectPostBoxIDRequiresAProviderCatalogueMatch(t *testing.T) {
	boxes := []tapin.PostPackingBox{
		{ID: 14, Title: "30*20*20 cm", LengthCm: 30, WidthCm: 20, HeightCm: 20},
		{ID: 15, Title: "35*25*20 cm", LengthCm: 35, WidthCm: 25, HeightCm: 20},
	}
	if got, err := selectPostBoxID("", "14", boxes); err != nil || got != 14 {
		t.Fatalf("default box = %d, %v; want 14", got, err)
	}
	if got, err := selectPostBoxID("15", "14", boxes); err != nil || got != 15 {
		t.Fatalf("explicit box = %d, %v; want 15", got, err)
	}
	if _, err := selectPostBoxID("4", "14", boxes); err == nil {
		t.Fatal("an unknown provider box must be rejected")
	}
}
