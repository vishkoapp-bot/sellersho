package repository

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestSellerPlanConcurrentFreeMonthAndWalletRenewal(t *testing.T) {
	db := openFinanceBalanceDB(t)
	db.SetMaxOpenConns(5)
	ctx := context.Background()
	const owner = "00000000-0000-4000-8000-000000000001"
	const store = "plan-fixture"
	seedFinanceBalance(t, db, store, 20000000)
	if _, err := db.Exec(`UPDATE seller_profiles SET trial_used=false`); err != nil {
		t.Fatal(err)
	}
	repo := NewFinanceRepository(db)
	type outcome struct {
		ack *SellerServiceAcknowledgment
		key string
		err error
	}
	start := make(chan struct{})
	out := make(chan outcome, 2)
	free := SellerPlanQuote{ListedPrice: 199000}
	for _, k := range []string{"tab-a", "tab-b"} {
		go func(key string) {
			<-start
			a, e := repo.PurchaseQuotedSellerPlan(ctx, owner, store, "bronze", &free, key)
			out <- outcome{a, key, e}
		}(k)
	}
	close(start)
	a, b := <-out, <-out
	if a.err != nil {
		a, b = b, a
	}
	if a.err != nil || !errors.Is(b.err, ErrPlanChanged) || !a.ack.Trial || a.ack.Amount != 0 || a.ack.DurationDays < 28 || a.ack.DurationDays > 31 || a.ack.Revision != 1 {
		t.Fatalf("concurrent activation %+v %+v", a, b)
	}
	assertWallet := func(count int, balance int64) {
		t.Helper()
		var purchases int
		if err := db.QueryRow(`SELECT count(*) FROM seller_service_purchases`).Scan(&purchases); err != nil || purchases != count {
			t.Fatalf("receipts %d, want %d, %v", purchases, count, err)
		}
		x, err := repo.GetStoreBalance(ctx, store)
		if err != nil || x.AvailableAmount != balance {
			t.Fatalf("balance %+v %v", x, err)
		}
	}
	assertWallet(0, 20000000)
	if _, err := repo.PurchaseQuotedSellerPlan(ctx, owner, store, "bronze", &SellerPlanQuote{ListedPrice: 1, Amount: 1, Revision: 1}, "bad-price"); !errors.Is(err, ErrPlanChanged) {
		t.Fatalf("stale quote %v", err)
	}
	annual := SellerPlanQuote{ListedPrice: 14900000, Amount: 14900000, Revision: 1}
	paid, err := repo.PurchaseQuotedSellerPlan(ctx, owner, store, "platinum", &annual, "upgrade")
	if err != nil || paid.Trial || paid.Revision != 2 || paid.Amount != 14900000 || paid.PlanExpiresAt.Sub(a.ack.PlanExpiresAt) < 364*24*time.Hour {
		t.Fatalf("annual upgrade %+v %v", paid, err)
	}
	if _, err := repo.PurchaseQuotedSellerPlan(ctx, owner, store, "bronze", &free, "lower"); !errors.Is(err, ErrPlanDowngrade) {
		t.Fatalf("downgrade: %v", err)
	}
	for _, item := range []struct {
		service, key string
		quote        SellerPlanQuote
		ack          *SellerServiceAcknowledgment
	}{
		{"bronze", a.key, free, a.ack}, {"platinum", "upgrade", annual, paid},
	} {
		got, err := repo.PurchaseQuotedSellerPlan(ctx, owner, store, item.service, &item.quote, item.key)
		if err != nil || got.Revision != item.ack.Revision || !got.PlanExpiresAt.Equal(item.ack.PlanExpiresAt) {
			t.Fatalf("replay %+v %v", got, err)
		}
	}
	assertWallet(1, 5100000)
}
