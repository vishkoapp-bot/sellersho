package main

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestStoreDiscountCampaignActivation(t *testing.T) {
	db := setupTestPostgresDB(t)
	ctx := context.Background()
	repo := repository.NewStoreRepository(db)
	owner, _ := seedCandidateSeller(t, db)
	store := seedCandidateStore(t, db, repo, owner)
	product, variant := "promo-"+uuid.NewString(), uuid.NewString()
	seedCandidateProduct(t, db, product, "Campaign fixture", nil, 500, true)
	seedCandidateFixtureRow(t, db, `INSERT INTO product_variants(id,product_id,spnc,variant_name,stock,min_cart_qty,is_active,inventory_mode)
		VALUES ($1,$2,$3,'Model',1,2,true,'tracked')`, `DELETE FROM product_variants WHERE id=$1`,
		variant, product, uuid.NewString()[:8])
	if err := repo.SaveStoreProducts(ctx, owner, store.Slug, []string{product}); err != nil {
		t.Fatal(err)
	}
	start := time.Now()
	campaign := domain.SellerDiscountCampaign{ID: uuid.NewString(), StoreID: store.ID, Name: "Campaign fixture",
		Scope: "variant", TargetID: variant, Mode: "percent", Value: 10, StartsAt: start, EndsAt: start.Add(time.Hour), IsActive: true}
	if _, err := repo.CreateStoreDiscountCampaign(ctx, campaign); !errors.Is(err, repository.ErrDiscountTargetUnavailable) {
		t.Fatalf("unbuyable variant should reject activation: %v", err)
	}
	campaign.IsActive = false
	if _, err := repo.CreateStoreDiscountCampaign(ctx, campaign); err != nil {
		t.Fatalf("draft should remain editable: %v", err)
	}
	active := true
	patch := domain.SellerDiscountCampaignPatch{IsActive: &active}
	if _, err := repo.UpdateStoreDiscountCampaign(ctx, store.ID, campaign.ID, patch); !errors.Is(err, repository.ErrDiscountTargetUnavailable) {
		t.Fatalf("unbuyable variant should reject reactivation: %v", err)
	}
	if _, err := db.Exec(`UPDATE product_variants SET stock=2 WHERE id=$1`, variant); err != nil {
		t.Fatal(err)
	}
	if found, err := repo.UpdateStoreDiscountCampaign(ctx, store.ID, campaign.ID, patch); err != nil || !found {
		t.Fatalf("buyable variant should activate: found=%t err=%v", found, err)
	}
	if _, err := db.Exec(`UPDATE product_variants SET stock=0 WHERE id=$1`, variant); err != nil {
		t.Fatal(err)
	}
	active = false
	if found, err := repo.UpdateStoreDiscountCampaign(ctx, store.ID, campaign.ID, patch); err != nil || !found {
		t.Fatalf("unbuyable variant can still deactivate: found=%t err=%v", found, err)
	}
}
