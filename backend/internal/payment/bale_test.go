package payment

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestBaleWalletProtocol(t *testing.T) {
	bot := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload map[string]any
		if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&payload) != nil {
			t.Error("expected a JSON POST")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		switch r.URL.Path {
		case "/getMe":
			_, _ = w.Write([]byte(`{"ok":true,"result":{"username":"Shop_Test_Bot","is_bot":true}}`))
		case "/sendInvoice":
			prices, _ := json.Marshal(payload["prices"])
			if payload["chat_id"] != float64(42) || payload["payload"] != "bale_order" || string(prices) != `[{"amount":125000,"label":"مبلغ سفارش"}]` {
				t.Error("invoice attributes do not match the order")
			}
			_, _ = w.Write([]byte(`{"ok":true,"result":{"message_id":12}}`))
		case "/getUpdates":
			if payload["offset"] != float64(80) {
				t.Error("wrong acknowledgment offset")
			}
			_, _ = w.Write([]byte(`{"ok":true,"result":[{"update_id":80,"pre_checkout_query":{"id":"a","from":{"id":42},"currency":"IRR","total_amount":125000,"invoice_payload":"bale_order"}},{"update_id":81,"message":{"successful_payment":{"currency":"IRR","total_amount":125000,"invoice_payload":"bale_order","telegram_payment_charge_id":"a"}}}]}`))
		case "/answerPreCheckoutQuery":
			if payload["pre_checkout_query_id"] != "a" || payload["ok"] != true {
				t.Error("wrong pre-checkout answer")
			}
			_, _ = w.Write([]byte(`{"ok":true,"result":true}`))
		case "/inquireTransaction":
			if payload["transaction_id"] != "a" {
				t.Error("wrong inquiry identity")
			}
			_, _ = w.Write([]byte(`{"ok":true,"result":{"id":"a","userID":42,"status":"paid","amount":125000}}`))
		default:
			t.Errorf("unexpected API method path %q", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer bot.Close()
	client := &BaleClient{endpoint: bot.URL + "/", username: "shop_test_bot", providerToken: BaleTestProviderToken, http: bot.Client()}
	ctx := context.Background()
	if err := client.ValidateBot(ctx); err != nil {
		t.Fatal(err)
	}
	if got := client.PaymentURL("bale_order"); got != "https://ble.ir/shop_test_bot?start=bale_order" {
		t.Fatalf("unexpected start link %q", got)
	}
	if err := client.SendInvoice(ctx, 42, "order", "bale_order", 125000); err != nil {
		t.Fatal(err)
	}
	updates, err := client.GetUpdates(ctx, 80)
	if err != nil || len(updates) != 2 || updates[0].PreCheckout == nil || updates[1].Message == nil {
		t.Fatalf("unexpected updates: %v, %v", updates, err)
	}
	query := updates[0].PreCheckout
	payment := updates[1].Message.SuccessfulPayment
	if payment == nil || payment.ChargeID != query.ID || payment.BaleInvoiceEvent != query.BaleInvoiceEvent || query.From.ID != 42 {
		t.Fatal("payment update did not match pre-checkout")
	}
	if err := client.AnswerPreCheckout(ctx, query.ID, true); err != nil {
		t.Fatal(err)
	}
	transaction, err := client.Inquire(ctx, payment.ChargeID)
	if err != nil || transaction != (BaleTransaction{ID: "a", UserID: 42, Status: "paid", Amount: 125000}) {
		t.Fatalf("unexpected inquiry: %+v, %v", transaction, err)
	}
}

func TestBaleAmountRejectsInvalidOrOutOfRangeToman(t *testing.T) {
	for _, toman := range []int64{-1, 0, 214748365} {
		if _, ok := BaleAmount(toman); ok {
			t.Errorf("accepted %d toman", toman)
		}
	}
	if got, ok := BaleAmount(12500); !ok || got != 125000 {
		t.Fatalf("got %d rial, valid=%v", got, ok)
	}
}

func TestBaleReceiptReferenceFitsExistingColumn(t *testing.T) {
	const chargeID = "9e7302d5-be37-421d-91af-35fb58d45e9b"
	got := BaleReceiptReference(chargeID)
	if len(got) > 30 || got != BaleReceiptReference(chargeID) || got == BaleReceiptReference(chargeID+"x") {
		t.Fatal("long Bale references must be stable, distinguishable and fit the transaction column")
	}
	if got := BaleReceiptReference("1234"); got != "bale:1234" {
		t.Fatalf("short reference changed: %q", got)
	}
}
