package tapin

import (
	"context"
	"encoding/json"
	"errors"
	"math/big"
	"strings"
)

const postQuotePath = "/api/v2/public/order/post/check-price/"

// The check-price API requires explicit nulls for unused contact fields.
// It does not receive a manual order ID or any registration instructions.
type PostQuoteRequest struct {
	ShopID         string        `json:"shop_id"`
	City           int           `json:"city_code"`
	Province       int           `json:"province_code"`
	BoxID          int           `json:"box_id"`
	Address        string        `json:"address"`
	PostalCode     string        `json:"postal_code"`
	Mobile         string        `json:"mobile"`
	FirstName      string        `json:"first_name"`
	LastName       string        `json:"last_name"`
	Employee       int           `json:"employee_code"`
	Payment        int           `json:"pay_type"`
	OrderType      int           `json:"order_type"`
	PacketType     int           `json:"packet_type"`
	NonStandard    bool          `json:"non_standard_package"`
	Insurance      bool          `json:"has_insurance"`
	Packaging      int           `json:"package_weight"`
	PackagingPrice int           `json:"packaging_price"`
	Prepaid        int           `json:"pre_paid_price"`
	Phone          *string       `json:"phone"`
	Email          *string       `json:"email"`
	Description    *string       `json:"description"`
	Products       []PostProduct `json:"products"`
}

// Tapin serializes integer rial amounts as both 254650 and 254650.0.
// Never round a malformed or fractional rial or accept a missing price.
func positiveRials(raw json.RawMessage) (int64, error) {
	if len(raw) > 30 || strings.ContainsAny(string(raw), "eE/\"") {
		return 0, errors.New("invalid Tapin amount")
	}
	n, ok := new(big.Rat).SetString(string(raw))
	if !ok || !n.IsInt() || !n.Num().IsInt64() || n.Sign() <= 0 {
		return 0, errors.New("invalid Tapin amount")
	}
	return n.Num().Int64(), nil
}

func (c *Client) PostCheckPrice(ctx context.Context, token string, req PostQuoteRequest) (int64, error) {
	raw, err := c.Call(ctx, token, postQuotePath, req)
	if err != nil {
		return 0, err
	}
	var result struct {
		Total  json.RawMessage `json:"total_price"`
		Weight int             `json:"total_weight"`
	}
	if err = json.Unmarshal(raw, &result); err != nil {
		return 0, err
	}
	expected := req.Packaging
	for _, p := range req.Products {
		expected += p.Weight * p.Count
	}
	if result.Weight != expected || expected <= 0 {
		return 0, errors.New("Tapin Post weight mismatch")
	}
	return positiveRials(result.Total)
}
