package main

import (
	"context"
	"encoding/json"
	"github.com/drup/platform/internal/tapin"
	"testing"
)

func TestParcelGeometry(t *testing.T) {
	small := tapin.Box{ID: "1", IsActive: true, LengthCm: 20, WidthCm: 10, HeightCm: 10}
	large := tapin.Box{ID: "2", IsActive: true, LengthCm: 30, WidthCm: 20, HeightCm: 10}
	item := shippingQuoteLine{LengthMM: 100, WidthMM: 100, HeightMM: 200, WeightG: 200, Quantity: 1}
	for _, tc := range []struct {
		qty, weight, packages int
		first                 string
	}{
		{1, 200, 1, "1"}, {2, 200, 1, "2"}, {3, 200, 1, "2"}, {4, 200, 2, "2"}, {2, 16000, 2, "1"}, {1, 31000, 0, ""}, {1, 0, 0, ""}, {1001, 1, 0, ""},
	} {
		item.Quantity = tc.qty
		item.WeightG = tc.weight
		got, err := packCart([]shippingQuoteLine{item}, []tapin.Box{large, small}, 30000, true)
		if (err == nil) != (tc.packages > 0) || len(got) != tc.packages || len(got) > 0 && got[0].box.ID != tc.first {
			t.Fatalf("case %+v %v %v", tc, got, err)
		}
		n := 0
		for _, b := range got {
			for _, l := range b.lines {
				n += l.Quantity
			}
		}
		if err == nil && n != tc.qty {
			t.Fatal("lost units")
		}
	}
	item.Quantity = 1
	item.WeightG = 1200
	for _, dim := range []int{0, 301, 1000} {
		item.HeightMM = dim
		if _, e := packCart([]shippingQuoteLine{item}, []tapin.Box{large}, 30000, true); e == nil {
			t.Fatal("accepted unknown or oversized dimension")
		}
	}
}
func TestParcelNoGuessOrSilentDowngrade(t *testing.T) {
	rp := tapinTestSetup(t)
	m := newTapinMock(t)
	for _, stmt := range []string{
		"UPDATE product_variants SET length_mm=1000 WHERE product_id='p-tapin'",
		"UPDATE product_variants SET length_mm=NULL WHERE product_id='p-tapin';UPDATE products SET length_mm=NULL WHERE id='p-tapin'",
		"UPDATE product_variants SET length_mm=100,weight_grams=NULL WHERE product_id='p-tapin';UPDATE products SET weight_grams=NULL WHERE id='p-tapin'",
	} {
		if _, e := rp.db.Exec(stmt); e != nil {
			t.Fatal(e)
		}
		r := tapinQuoteRequest(t, rp, `{"productId":"p-tapin","quantity":1}`, tapinQuoteDestQom)
		if r.Code == 200 {
			t.Fatal(r.Body.String())
		}
	}
	if len(m.calls("/check-price/")) > 0 {
		t.Fatal("quoted with invalid measurements")
	}
}
func TestParcelSplitAndRegister(t *testing.T) {
	t.Run("complete", func(t *testing.T) { testSplitRegistration(t, false) })
	t.Run("second response lost", func(t *testing.T) { testSplitRegistration(t, true) })
}

func testSplitRegistration(t *testing.T, partial bool) {
	rp := tapinTestSetup(t)
	m := newTapinMock(t)
	if partial {
		m.setMode("/post/register/", "drop-second")
	}
	if _, e := rp.db.Exec(`UPDATE products SET length_mm=300,width_mm=200,height_mm=200 WHERE id='p-heavy'`); e != nil {
		t.Fatal(e)
	}
	rec := tapinQuoteRequest(t, rp, `{"productId":"p-heavy","quantity":2}`, tapinQuoteDestQom)
	var q shippingQuote
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &q) != nil || len(q.Plans) != 0 || len(q.Legs) != 1 || len(q.Legs[0].Parcels) != 2 || q.TotalShipping != 342848 {
		t.Fatal(rec.Body.String())
	}
	body := `{"storeId":"central","paymentMethod":"cash","customerInfo":{"fullName":"مشتری تست","phone":"09120000000","province":"قم","city":"قم","address":"خیابان تست","postalCode":"3711111111"},"items":[{"productId":"p-heavy","quantity":2}],"shippingQuoteId":"` + q.QuoteID + `"}`
	id := gap13OrderID(t, tapinCreateOrder(t, rp, body))
	if _, e := rp.db.Exec("UPDATE orders SET status='processing',payment_status='paid' WHERE id=$1", id); e != nil {
		t.Fatal(e)
	}
	if _, e := rp.db.Exec("UPDATE supplier_shipments SET status='processing' WHERE order_id=$1", id); e != nil {
		t.Fatal(e)
	}
	submit := func(s string) tapinSubmitOutcome {
		return submitShippingViaTapin(context.Background(), "sup-tapin", id, s, "", "actor-1", rp.shipmentRepo, rp.orderRepo, rp.tapinRepo, true)
	}
	if submit("tipax").Status != 409 {
		t.Fatal("accepted wrong service")
	}
	wantStatus, wantCount := 200, 2
	if partial {
		wantStatus, wantCount = 409, 1
	}
	if out := submit("post"); out.Status != wantStatus {
		t.Fatalf("registration %v", out)
	}
	if submit("post").Status == 200 {
		t.Fatal("duplicate")
	}
	calls := m.calls("/register/")
	if len(calls) != 2 || calls[0]["manual_id"] == calls[1]["manual_id"] || calls[0]["package_weight"] != float64(0) {
		t.Fatal("incorrect per-parcel registration")
	}
	var count int
	if err := rp.db.QueryRow("SELECT count(*) FROM order_tapin_parcels WHERE order_id=$1 AND tracking_number IS NOT NULL", id).Scan(&count); err != nil || count != wantCount {
		t.Fatal(err, count)
	}
}
