package tapin

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
)

// postRegisterPath is the official Tapin Post registration endpoint.
const postRegisterPath = "/api/v2/public/order/post/register/"
const postOrderLabelPath = "/api/v2/public/order/post/detail/label/"

// PostProduct is one product line in a Post registration request. Prices are
// in rials, while the platform converts its toman order prices before calling
// this client.
type PostProduct struct {
	Count     int    `json:"count"`
	Discount  int64  `json:"discount"`
	Price     int64  `json:"price"`
	Title     string `json:"title"`
	Weight    int    `json:"weight"`
	ProductID *int64 `json:"product_id"`
}

// PostRegisterRequest mirrors the fields documented by Tapin's Post API.
// Optional kiosk/presenter fields are omitted unless the caller explicitly
// supplies them. Postal code remains a string so leading zeroes are not lost.
type PostRegisterRequest struct {
	RegisterType       int           `json:"register_type"`
	ShopID             string        `json:"shop_id"`
	Address            string        `json:"address"`
	CityCode           int           `json:"city_code"`
	ProvinceCode       int           `json:"province_code"`
	Description        *string       `json:"description,omitempty"`
	Email              *string       `json:"email,omitempty"`
	EmployeeCode       int           `json:"employee_code"`
	FirstName          string        `json:"first_name"`
	LastName           string        `json:"last_name"`
	Mobile             string        `json:"mobile"`
	Phone              *string       `json:"phone,omitempty"`
	PostalCode         string        `json:"postal_code"`
	PayType            int           `json:"pay_type"`
	OrderType          int           `json:"order_type"`
	BoxID              int           `json:"box_id"`
	PacketType         int           `json:"packet_type"`
	NonStandardPackage bool          `json:"non_standard_package"`
	KioskID            *int          `json:"kiosk_id,omitempty"`
	Duration           *int          `json:"duration,omitempty"`
	PrePaidPrice       int64         `json:"pre_paid_price"`
	PackagingPrice     int64         `json:"packaging_price"`
	PackageWeight      int           `json:"package_weight"`
	PresenterCode      *int          `json:"presenter_code,omitempty"`
	ManualID           string        `json:"manual_id"`
	HasInsurance       bool          `json:"has_insurance"`
	ContentType        int           `json:"content_type"`
	ParcelTurning      *bool         `json:"parcel_turning,omitempty"`
	Products           []PostProduct `json:"products"`
}

// PostRegisterResult contains the provider identifiers needed by the local
// shipment state machine. Additional money fields are retained for auditing.
type PostRegisterResult struct {
	Barcode                string `json:"barcode"`
	ID                     string `json:"id"`
	OrderID                int64  `json:"order_id"`
	Status                 int    `json:"status"`
	SendPrice              int64  `json:"send_price"`
	SendPriceTax           int64  `json:"send_price_tax"`
	InsurancePrice         int64  `json:"insurance_price"`
	InsuranceTax           int64  `json:"insurance_tax"`
	TotalPrice             int64  `json:"total_price"`
	FinalPayPrice          int64  `json:"final_pay_price"`
	ProductPrice           int64  `json:"product_price"`
	PrePaidPrice           int64  `json:"pre_paid_price"`
	TotalSendPriceDiscount int64  `json:"total_send_price_discount"`
}

// PostRegisterOrder registers one parcel with the Post service. The endpoint
// acknowledges success with HTTP-style status 200 inside Tapin's envelope;
// Client.Call handles that status while preserving the provider error message.
func (c *Client) PostRegisterOrder(ctx context.Context, token string, req PostRegisterRequest) (*PostRegisterResult, error) {
	entries, err := c.Call(ctx, token, postRegisterPath, req)
	if err != nil {
		return nil, err
	}
	var result PostRegisterResult
	if err := json.Unmarshal(entries, &result); err != nil {
		return nil, fmt.Errorf("tapin: decode Post register entries: %w", err)
	}
	if strings.TrimSpace(result.Barcode) == "" {
		return nil, errors.New("tapin: Post register succeeded but returned no barcode")
	}
	if strings.TrimSpace(result.ID) == "" {
		return nil, errors.New("tapin: Post register succeeded but returned no provider order id")
	}
	return &result, nil
}

// PostOrderLabels retrieves the provider's HTML labels for one or more Post
// order IDs. Unlike the JSON-envelope endpoints, Tapin returns the document
// directly. The official contract uses the raw JWT authorization value and
// the request keys shop_id + orders.
func (c *Client) PostOrderLabels(ctx context.Context, token, shopID string, orderIDs []string) (int, string, []byte, error) {
	shopID = strings.TrimSpace(shopID)
	if shopID == "" || len(orderIDs) == 0 {
		return 0, "", nil, errors.New("tapin: shop and Post order ids required")
	}
	orders := make([]string, 0, len(orderIDs))
	for _, id := range orderIDs {
		id = strings.TrimSpace(id)
		if id == "" {
			return 0, "", nil, errors.New("tapin: Post order id required")
		}
		orders = append(orders, id)
	}
	return c.PostRaw(ctx, token, postOrderLabelPath, map[string]interface{}{
		"shop_id": shopID,
		"orders":  orders,
	})
}
