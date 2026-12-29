package main

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
)

func TestSellerOrderSummaryPrivacy(t *testing.T) {
	private := "must-not-reach-seller"
	variant := "سبز"
	order := domain.Order{
		ID: "sale", OrderNumber: "ORDER-1", TrackingCode: "TRK-012", CustomerUserID: &private,
		CustomerFullName: private, CustomerPhone: private, CustomerProvince: private,
		CustomerCity: private, CustomerPostalCode: private, CustomerAddress: private,
		DisputeReason: &private, ShippingLabel: &private, IdempotencyKey: &private,
		PayableAmount: 75000, DropshipperProfit: 5000,
		Items: []domain.OrderItem{{ProductTitle: "کالا", Quantity: 2, VariantName: &variant}},
	}
	summary := sellerOrderSummary(order)
	raw, err := json.Marshal(summary)
	if err != nil {
		t.Fatal(err)
	}
	for _, forbidden := range []string{private, "customer", "shippingLabel", "disputeReason", "idempotencyKey", "platformProfit", "platformFee", "wholesaleCost"} {
		if strings.Contains(string(raw), forbidden) {
			t.Errorf("seller payload includes %s", forbidden)
		}
	}
	if summary["trackingCode"] != "TRK-012" || summary["payableAmount"] != int64(75000) || summary["dropshipperProfit"] != int64(5000) || !strings.Contains(string(raw), "سبز") || !strings.Contains(string(raw), "کالا") {
		t.Fatal("seller data missing")
	}
	if order.CustomerAddress != private || order.CustomerUserID == nil || *order.ShippingLabel != private {
		t.Fatal("order was mutated")
	}
}

func TestSellerTrackingLabelPrivacy(t *testing.T) {
	rp := tapinTestSetup(t)
	tapinSeedOrder(t, rp, "private-label", "p-tapin", 1, 10000)
	const owner = "00000000-0000-4000-8000-000000000001"
	_, err := rp.db.Exec(`ALTER TABLE stores ALTER COLUMN owner_user_id TYPE uuid USING owner_user_id::uuid;
 UPDATE stores SET owner_user_id='00000000-0000-4000-8000-000000000001' WHERE id='store-central';
 UPDATE orders SET shipping_label='private-address',tracking_code='TRK-012' WHERE id='private-label'`)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range []struct {
		role, id string
		status   int
		label    bool
	}{
		{"seller", owner, 200, false},
		{"seller", "00000000-0000-4000-8000-000000000002", 403, false},
		{"customer", "11111111-1111-1111-1111-111111111111", 200, true},
		{"admin", owner, 200, true},
	} {
		ctx := context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: c.id, Role: c.role})
		w := httptest.NewRecorder()
		handleOrderShipping(w, httptest.NewRequest("GET", "/", nil), ctx, "private-label", rp.orderRepo, rp.shipmentRepo)
		if w.Code != c.status || strings.Contains(w.Body.String(), "private-address") != c.label {
			t.Errorf("role %s status %d, unexpected label access", c.role, w.Code)
		}
		if c.status == 200 && !strings.Contains(w.Body.String(), "TRK-012") {
			t.Error("lost tracking")
		}
	}
}
