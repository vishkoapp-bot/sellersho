package main

import "testing"

func TestNewDemoProductIsStableAndClearlyLabelled(t *testing.T) {
	c := category{ID: "cat", Title: "کالای دیجیتال", Slug: "digital", ImageURL: "https://example.test/digital.jpg"}
	first, second := newDemoProduct(c, 1), newDemoProduct(c, 1)
	if first.ID != second.ID || first.Slug != second.Slug {
		t.Fatalf("demo identity must be stable: %#v %#v", first, second)
	}
	if first.ImageURL != c.ImageURL || first.Price <= 0 {
		t.Fatalf("demo image/price missing: %#v", first)
	}
	if first.Title == "" || first.Description == "" || first.Category.Slug != "digital" {
		t.Fatalf("demo content incomplete: %#v", first)
	}
}

func TestInheritedImagePrefersNearestAvailableAncestor(t *testing.T) {
	root := category{ID: "root", ImageURL: "https://example.test/root.jpg"}
	child := category{ID: "child", ParentID: "root"}
	if got := inheritedImage(child, map[string]category{"root": root, "child": child}); got != root.ImageURL {
		t.Fatalf("got %q", got)
	}
}
