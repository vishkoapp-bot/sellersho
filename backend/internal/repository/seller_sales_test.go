package repository

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

func TestSellerOrdersSearchUsesStoreAndWorkBeforePaging(t *testing.T) {
	db := operationsDB(t)
	ctx := context.Background()
	a, b := opsFixtureNew(t, db), opsFixtureNew(t, db)
	wanted, _ := opsOrder(t, db, a, true)
	other, _ := opsOrder(t, db, b, true)
	unpaid, _ := opsOrder(t, db, a, false)
	opsExec(t, db, `UPDATE orders SET customer_city='کرج', tracking_code='TRK-' || id || '-B704', tracking_number='1002', status='delivered_unconfirmed' WHERE id IN ($1,$2,$3)`, wanted, other, unpaid)

	repo := NewOrderRepository(db)
	for _, search := range []string{"۱۰۰۲", "B704", "trk-"} {
		page, err := repo.GetSellerOrdersPage(ctx, a.store, ListPageOptions{Limit: 1}, "follow-up", search)
		if err != nil || len(page.Items) != 1 || page.Items[0].ID != wanted || page.HasMore {
			t.Fatalf("search %q returned %+v, %v", search, page, err)
		}
	}
	for _, search := range []string{"%", "کرج", "كرج"} {
		page, err := repo.GetSellerOrdersPage(ctx, a.store, ListPageOptions{Limit: 1}, "", search)
		if err != nil || len(page.Items) > 0 {
			t.Fatalf("unexpected match for %q: %v", search, err)
		}
	}
}

func TestSellerReturnsPageIncludesOrderItemAndVerifiedRefundEvidence(t *testing.T) {
	db, f, warehouse, order := fin003VerifiedPaidOrder(t)
	ctx := context.Background()
	ret := fin003ReceivedReturn(t, db, f, warehouse, order)
	repo := NewOrderRepository(db)
	refunded, _, err := repo.RefundCustomerReturn(ctx, ret, f.user)
	if err != nil {
		t.Fatal(err)
	}

	other := opsFixtureNew(t, db)
	otherOrder, _ := opsOrder(t, db, other, true)
	otherCode := "RET-101-" + uuid.NewString()[:8]
	fin005ReturnFixtureExec(t, db, otherOrder, `INSERT INTO customer_returns(id,order_id,customer_id,status,reason,return_code) VALUES($1,$2,$3,'requested','test',$4)`, uuid.NewString(), otherOrder, other.user, otherCode)
	newerOrder, _ := opsOrder(t, db, f, true)
	newerReturn := uuid.NewString()
	fin005ReturnFixtureExec(t, db, newerOrder, `INSERT INTO customer_returns(id,order_id,customer_id,status,reason,return_code,created_at) VALUES($1,$2,$3,'requested','test',$4,NOW()+INTERVAL '1 minute')`, newerReturn, newerOrder, f.user, "RET-102-"+newerReturn[:8])
	first, err := repo.GetSellerReturnsPage(ctx, f.store, ListPageOptions{Limit: 1}, "")
	if err != nil || len(first.Items) != 1 || first.Items[0].ID != newerReturn || !first.HasMore || first.NextCursor == "" {
		t.Fatalf("first returns page %+v, %v", first, err)
	}
	next, err := repo.GetSellerReturnsPage(ctx, f.store, ListPageOptions{Limit: 1, Cursor: first.NextCursor}, "")
	if err != nil || len(next.Items) != 1 || next.Items[0].ID != ret || next.HasMore {
		t.Fatalf("second returns page %+v, %v", next, err)
	}
	var reference string
	if err := db.QueryRow(`SELECT order_number FROM orders WHERE id=$1`, order).Scan(&reference); err != nil {
		t.Fatal(err)
	}
	page, err := repo.GetSellerReturnsPage(ctx, f.store, ListPageOptions{Limit: 1}, reference)
	if err != nil || len(page.Items) != 1 || page.HasMore {
		t.Fatalf("seller returns page %+v, %v", page, err)
	}
	row := page.Items[0]
	if row.ID != ret || row.OrderNumber != reference || len(row.Items) != 1 || row.Items[0].ProductTitle == "" {
		t.Fatalf("return lacks matching order and item: %+v", row)
	}
	if row.RefundedAmount == nil || *row.RefundedAmount != refunded || row.ProfitReducedAmount <= 0 || row.ProfitLocked {
		t.Fatalf("return lacks verified financial values: %+v", row)
	}
	page, err = repo.GetSellerReturnsPage(ctx, f.store, ListPageOptions{Limit: 1}, otherCode)
	if err != nil || len(page.Items) != 0 {
		t.Fatalf("other store return leaked: %+v, %v", page, err)
	}
}
