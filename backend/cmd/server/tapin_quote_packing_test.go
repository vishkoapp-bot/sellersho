package main

import (
	"strings"
	"testing"

	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
)

func TestTapinMillimeterConversionDoesNotPickABoxTooSmall(t *testing.T) {
	boxes := []tapin.Box{
		{ID: "3", LengthCm: 20, WidthCm: 20, HeightCm: 15, IsActive: true},
		{ID: "4", LengthCm: 30, WidthCm: 20, HeightCm: 20, IsActive: true},
	}
	box, oversize, ok := tapin.PickBox(boxes, tapinDimensionCM(201), tapinDimensionCM(200), tapinDimensionCM(150), 1000, "4")
	if !ok || oversize || box.ID != "4" {
		t.Fatalf("box %q, oversize %v, ok %v, want fitting box 4", box.ID, oversize, ok)
	}
}

func TestTapinFareCacheSeparatesCredentialChanges(t *testing.T) {
	original := repository.SupplierTapinCredentials{SupplierID: "supplier", ShopID: "shop-1", Token: "fixture-original-token"}
	rotated := original
	rotated.Token = "fixture-rotated-token"
	newShop := original
	newShop.ShopID = "shop-2"
	key := tapinCredentialCacheKey(original)
	if key == tapinCredentialCacheKey(rotated) || key == tapinCredentialCacheKey(newShop) || strings.Contains(key, original.Token) {
		t.Fatal("fare cache key must change with the shop or token and exclude raw tokens")
	}
}
