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
	want := []string{"niche-1", "category:pet"}
	if err := save(f.owner, f.first, "niche-1", "category:cat-food", "category:pet"); err != nil {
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

func TestSellerTopicQuotaCountsWearableBranchOnce(t *testing.T) {
	f := prepareMembership(t)
	ctx := context.Background()
	f.db.SetMaxOpenConns(1)
	if _, err := f.db.Exec(`
 CREATE TEMP TABLE categories(id text primary key, title text, slug text, parent_id text, is_active bool);
 INSERT INTO categories VALUES
 ('digital','کالای دیجیتال','digital',NULL,true),
 ('cat-dk-6890','ساعت و مچ بند هوشمند','wearable-gadget','digital',true),
 ('watch','ساعت هوشمند','smart-watch','cat-dk-6890',true),
 ('ring','حلقه هوشمند','smart-ring','cat-dk-6890',true),
 ('monitor','نمایشگر','monitor','digital',true),
 ('retired','پنهان','retired','cat-dk-6890',false);
 CREATE TEMP TABLE niches(id text primary key, title text, slug text, category_slug text, badge text, description text);
 INSERT INTO niches VALUES ('niche-smartwatch','گجت‌های پوشیدنی','smartwatch','digital',NULL,NULL);
 INSERT INTO niches(id) SELECT 'niche-'||n FROM generate_series(1,9)n`); err != nil {
		t.Fatal(err)
	}
	niches, err := repository.NewCatalogRepository(f.db).GetNiches(ctx, "digital")
	if err != nil || len(niches) != 1 || !reflect.DeepEqual(niches[0].TopicRootCategoryIDs, []string{"cat-dk-6890"}) {
		t.Fatalf("expected the actual wearable branch in the niche response: %+v %v", niches, err)
	}
	limit := []any{"niche-smartwatch", "niche-1", "niche-2", "niche-3", "niche-4", "niche-5", "niche-6", "niche-7", "niche-8", "niche-9"}
	save := func(values []any) error {
		return f.repo.SaveStoreSettings(ctx, f.owner, f.first, map[string]any{"selectedNicheIds": values})
	}
	if err := save(append(limit, "category:cat-dk-6890", "category:watch", "category:ring")); err != nil {
		t.Fatalf("covered categories consumed additional slots: %v", err)
	}
	read := func() {
		t.Helper()
		profile, err := f.repo.SellerProfile(ctx, f.owner)
		if err != nil || len(profile.NicheIDs) != len(limit) || profile.NicheIDs[0] != "niche-smartwatch" {
			t.Fatalf("expected 10 independent topics, got %+v %v", profile.NicheIDs, err)
		}
	}
	read()
	if err := save(append(limit, "category:monitor")); !errors.Is(err, repository.ErrPlanNiches) {
		t.Fatalf("an unrelated digital branch bypassed the plan limit: %v", err)
	}
	if err := save(append(limit, "category:retired")); !errors.Is(err, repository.ErrStoreInput) {
		t.Fatalf("an inactive branch bypassed topic validation: %v", err)
	}
	if _, err := f.db.Exec(`UPDATE seller_profiles SET niche_ids=niche_ids || ARRAY['category:watch'] WHERE owner_user_id=$1`, f.owner); err != nil {
		t.Fatal(err)
	}
	read()
}
