package main

import (
	"context"
	"errors"
	"reflect"
	"testing"

	"github.com/drup/platform/internal/repository"
)

func TestSellerTopicSelectionsRoundTripAcrossShops(t *testing.T) {
	f := prepareMembership(t)
	ctx := context.Background()
	// No changes to the platform's actual taxonomy, even in a shared test database.
	f.db.SetMaxOpenConns(1)
	if _, err := f.db.Exec(`
 CREATE TEMP TABLE categories(id text primary key, title text, slug text, parent_id text, is_active bool);
 INSERT INTO categories VALUES
 ('pet','حیوانات خانگی','pet',NULL,true),
 ('cat-food','غذای گربه','food-for-cats','pet',true),
 ('paused','پنهان','paused',NULL,false),
 ('orphan','زیرمجموعهٔ پنهان','orphan','paused',true),
 ('cycle','حلقه','loop','cycle',true);
 CREATE TEMP TABLE niches(id text primary key, title text, slug text, category_slug text, badge text, description text);
 INSERT INTO niches(id) SELECT 'niche-'||n FROM generate_series(1,10)n`); err != nil {
		t.Fatal(err)
	}

	catalog := repository.NewCatalogRepository(f.db)
	if rows, err := catalog.GetNiches(ctx, "no-curated-topics"); err != nil || rows == nil || len(rows) != 0 {
		t.Fatalf("empty curated list should encode as an array, so category browsing remains available: %#v %v", rows, err)
	}
	tree, err := catalog.TopicCategories(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if len(tree) != 2 || tree[0].ID != "cat-food" || tree[0].Slug != "food-for-cats" || tree[0].ParentID == nil || *tree[0].ParentID != "pet" || tree[1].ID != "pet" || tree[1].ParentID != nil {
		t.Fatalf("picker should only return reachable active categories: %+v", tree)
	}
	save := func(owner, store string, values ...any) error {
		return f.repo.SaveStoreSettings(ctx, owner, store, map[string]any{"selectedNicheIds": values})
	}
	want := []string{"niche-1", "category:cat-food", "category:pet"}
	if err := save(f.owner, f.first, want[0], want[1], want[2]); err != nil {
		t.Fatalf("save a niche, subcategory and category: %v", err)
	}
	for _, bad := range []string{"pet", "category:", "category:missing", "category:paused", "category:orphan", "category:cycle", "category:food-for-cats", "niche-missing", "category:cat-food"} {
		if err := save(f.owner, f.second, "category:cat-food", bad); !errors.Is(err, repository.ErrStoreInput) {
			t.Errorf("accepted %q: %v", bad, err)
		}
	}
	if err := save(f.other, f.second, "category:pet"); !errors.Is(err, repository.ErrStoreForbidden) {
		t.Fatalf("non-owner: %v", err)
	}
	if err := save(f.owner, f.second, "niche-1", "niche-2", "niche-3", "niche-4", "niche-5", "niche-6", "niche-7", "niche-8", "niche-9", "niche-10", "category:pet"); !errors.Is(err, repository.ErrPlanNiches) {
		t.Fatalf("combined plan limit: %v", err)
	}
	for _, slug := range []string{f.first, f.second} {
		s, err := f.repo.OwnedStore(ctx, f.owner, slug)
		if err != nil || !reflect.DeepEqual(s.SelectedNicheIDs, want) {
			t.Fatalf("shared selection not preserved: %v", err)
		}
	}
	if _, err := f.db.Exec("UPDATE categories SET is_active=false WHERE id='pet'"); err != nil {
		t.Fatal(err)
	}
	if err := save(f.owner, f.second, "niche-1"); err != nil {
		t.Fatalf("cannot remove retired branch: %v", err)
	}
}
