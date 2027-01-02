package payment

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"io"
	"math"
	"net/http"
	"regexp"
	"strings"
	"time"
)

const BaleTokenPrefix = "bale_"
const BaleTestProviderToken = "WALLET-TEST-1111111111111111"

var (
	baleBotName        = regexp.MustCompile("^[A-Za-z0-9_]{3,64}$")
	baleBotToken       = regexp.MustCompile("^[0-9]+:[A-Za-z0-9_-]+$")
	ErrBaleUnavailable = errors.New("Bale Bot API request failed")
)

type BaleClient struct {
	endpoint      string
	providerToken string
	username      string
	http          *http.Client
}

func NewBaleClient(username, botToken, providerToken string) (*BaleClient, error) {
	if !baleBotName.MatchString(username) || !baleBotToken.MatchString(botToken) || providerToken == "" {
		return nil, errors.New("Bale bot username and payment credentials are invalid or incomplete")
	}
	return &BaleClient{
		endpoint:      "https://" + baleAPIHost + "/bot" + botToken + "/",
		providerToken: providerToken,
		username:      username,
		http: &http.Client{
			Transport:     newBaleTransport(),
			Timeout:       6 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}, nil
}

func (c *BaleClient) PaymentURL(token string) string {
	return "https://ble.ir/" + c.username + "?start=" + token
}

func (c *BaleClient) TestMode() bool { return c.providerToken == BaleTestProviderToken }

func (c *BaleClient) ValidateBot(ctx context.Context) error {
	var bot struct {
		Username string `json:"username"`
		IsBot    bool   `json:"is_bot"`
	}
	if err := c.call(ctx, "getMe", nil, &bot); err != nil || !bot.IsBot || !strings.EqualFold(bot.Username, c.username) {
		return ErrBaleUnavailable
	}
	return nil
}

func BaleAmount(toman int64) (int64, bool) {
	// Bale documents ordinary integers as signed 32-bit values.
	if toman <= 0 || toman > math.MaxInt32/10 {
		return 0, false
	}
	return toman * 10, true
}

// The full charge ID remains in bale_payment_checkouts for provider inquiries.
// The existing transaction reference accepts at most 30 characters.
func BaleReceiptReference(chargeID string) string {
	if len(chargeID) <= 25 {
		return "bale:" + chargeID
	}
	digest := sha256.Sum256([]byte(chargeID))
	return "bale#" + base64.RawURLEncoding.EncodeToString(digest[:18])
}

type BaleUser struct {
	ID int64 `json:"id"`
}

type BaleInvoiceEvent struct {
	Currency string `json:"currency"`
	Amount   int64  `json:"total_amount"`
	Payload  string `json:"invoice_payload"`
}

type BalePreCheckout struct {
	BaleInvoiceEvent
	ID   string   `json:"id"`
	From BaleUser `json:"from"`
}

type BaleSuccessfulPayment struct {
	BaleInvoiceEvent
	ChargeID string `json:"telegram_payment_charge_id"`
}

type BaleMessage struct {
	Chat struct {
		ID   int64  `json:"id"`
		Type string `json:"type"`
	} `json:"chat"`
	Text              string                 `json:"text"`
	SuccessfulPayment *BaleSuccessfulPayment `json:"successful_payment"`
}

type BaleUpdate struct {
	ID          int64            `json:"update_id"`
	Message     *BaleMessage     `json:"message"`
	PreCheckout *BalePreCheckout `json:"pre_checkout_query"`
}

type BaleTransaction struct {
	ID     string `json:"id"`
	Status string `json:"status"`
	UserID int64  `json:"userID"`
	Amount int64  `json:"amount"`
}

func (c *BaleClient) GetUpdates(ctx context.Context, offset int64) ([]BaleUpdate, error) {
	var updates []BaleUpdate
	err := c.call(ctx, "getUpdates", map[string]any{"offset": offset, "limit": 50, "timeout": 2}, &updates)
	return updates, err
}

func (c *BaleClient) SendInvoice(ctx context.Context, chatID int64, orderNumber, token string, amount int64) error {
	return c.call(ctx, "sendInvoice", map[string]any{
		"chat_id":        chatID,
		"title":          "پرداخت سفارش فروشنده‌شو",
		"description":    "شماره سفارش " + orderNumber,
		"payload":        token,
		"provider_token": c.providerToken,
		"prices":         []map[string]any{{"label": "مبلغ سفارش", "amount": amount}},
	}, nil)
}

func (c *BaleClient) SendMessage(ctx context.Context, chatID int64, message string) error {
	return c.call(ctx, "sendMessage", map[string]any{"chat_id": chatID, "text": message}, nil)
}

func (c *BaleClient) AnswerPreCheckout(ctx context.Context, id string, approved bool) error {
	payload := map[string]any{"pre_checkout_query_id": id, "ok": approved}
	if !approved {
		payload["error_message"] = "پرداخت این صورتحساب ممکن نیست. وضعیت سفارش را در فروشنده‌شو بررسی کنید."
	}
	var answered bool
	if err := c.call(ctx, "answerPreCheckoutQuery", payload, &answered); err != nil || !answered {
		return ErrBaleUnavailable
	}
	return nil
}

func (c *BaleClient) Inquire(ctx context.Context, chargeID string) (BaleTransaction, error) {
	var tx BaleTransaction
	err := c.call(ctx, "inquireTransaction", map[string]string{"transaction_id": chargeID}, &tx)
	return tx, err
}

func (c *BaleClient) call(ctx context.Context, method string, params any, result any) error {
	if params == nil {
		params = struct{}{}
	}
	body, err := json.Marshal(params)
	if err != nil {
		return ErrBaleUnavailable
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.endpoint+method, bytes.NewReader(body))
	if err != nil {
		return ErrBaleUnavailable
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return ErrBaleUnavailable
	}
	defer resp.Body.Close()
	var envelope struct {
		OK     bool            `json:"ok"`
		Result json.RawMessage `json:"result"`
	}
	if resp.StatusCode != http.StatusOK ||
		json.NewDecoder(io.LimitReader(resp.Body, 2<<20)).Decode(&envelope) != nil ||
		!envelope.OK || len(envelope.Result) == 0 {
		return ErrBaleUnavailable
	}
	if result != nil && json.Unmarshal(envelope.Result, result) != nil {
		return ErrBaleUnavailable
	}
	return nil
}
