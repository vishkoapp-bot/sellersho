package tapin

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPostRegisterOrderUsesPostContractAndPreservesJwtAuthorization(t *testing.T) {
	isolateTapinTestBudget(t)
	var got PostRegisterRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != postRegisterPath {
			t.Fatalf("path = %q, want %q", r.URL.Path, postRegisterPath)
		}
		if authorization := r.Header.Get("Authorization"); authorization != "jwt fixture-token" {
			t.Fatalf("authorization = %q, want exact JWT value", authorization)
		}
		if err := json.NewDecoder(r.Body).Decode(&got); err != nil {
			t.Fatalf("decode request: %v", err)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"returns":{"status":200,"message":"عملیات با موفقیت انجام شد."},"entries":{"barcode":"21242000512705555221","id":"ebb7b63d-9eaf-4b7d-af7b-5235bcd428e6","order_id":16013,"status":0,"total_price":870628}}`))
	}))
	defer server.Close()

	result, err := NewClient(server.URL).PostRegisterOrder(context.Background(), "jwt fixture-token", PostRegisterRequest{
		RegisterType:  2,
		ShopID:        "shop-1",
		Address:       "خیابان تست",
		ProvinceCode:  1,
		CityCode:      2,
		FirstName:     "علی",
		LastName:      "رضایی",
		Mobile:        "09120000000",
		PostalCode:    "3711111111",
		PayType:       1,
		OrderType:     1,
		BoxID:         14,
		PacketType:    2,
		PackageWeight: 1000,
		ManualID:      "ORD-1-REF",
		HasInsurance:  true,
		Products:      []PostProduct{{Count: 1, Price: 500000, Weight: 500, Title: "محصول تست"}},
	})
	if err != nil {
		t.Fatalf("register: %v", err)
	}
	if result.Barcode != "21242000512705555221" || result.OrderID != 16013 {
		t.Fatalf("result = %+v", result)
	}
	if got.RegisterType != 2 || got.ShopID != "shop-1" || got.BoxID != 14 || got.PacketType != 2 || got.PackageWeight != 1000 || got.ManualID != "ORD-1-REF" {
		t.Fatalf("request = %+v", got)
	}
	if len(got.Products) != 1 || got.Products[0].Price != 500000 || got.Products[0].Weight != 500 || got.Products[0].Count != 1 {
		t.Fatalf("products = %+v", got.Products)
	}
}

func TestPostRegisterOrderReturnsProviderEnvelopeError(t *testing.T) {
	isolateTapinTestBudget(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"returns":{"status":401,"message":"اطلاعات سفارش نامعتبر است."},"entries":null}`))
	}))
	defer server.Close()

	_, err := NewClient(server.URL).PostRegisterOrder(context.Background(), "jwt fixture-token", PostRegisterRequest{ShopID: "shop-1"})
	var providerErr *UpstreamError
	if !errors.As(err, &providerErr) || providerErr.Status != 401 {
		t.Fatalf("error = %v, want Tapin status 401", err)
	}
}

func TestPostRegisterOrderRequiresProviderOrderID(t *testing.T) {
	isolateTapinTestBudget(t)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"returns":{"status":200,"message":"عملیات با موفقیت انجام شد."},"entries":{"barcode":"21242000512705555221","id":"","order_id":16013,"status":0}}`))
	}))
	defer server.Close()

	_, err := NewClient(server.URL).PostRegisterOrder(context.Background(), "jwt fixture-token", PostRegisterRequest{ShopID: "shop-1"})
	if err == nil || !strings.Contains(err.Error(), "no provider order id") {
		t.Fatalf("error = %v, want missing provider order id", err)
	}
}
