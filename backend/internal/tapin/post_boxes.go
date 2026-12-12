package tapin

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
)

const postPackingBoxesPath = "/api/v2/public/order/post/packing-box/"

// PostPackingBox is a provider catalogue entry. Its ID is the Post API's pk,
// which is separate from the local shipment box ID and the Tipax packing type.
type PostPackingBox struct {
	ID       int    `json:"id"`
	Title    string `json:"title"`
	LengthCm int    `json:"lengthCm"`
	WidthCm  int    `json:"widthCm"`
	HeightCm int    `json:"heightCm"`
}

// PostPackingBoxes reads the complete provider catalogue without registering
// a parcel. Validate subsequent pages so a partial result cannot look complete.
func (c *Client) PostPackingBoxes(ctx context.Context, token, shopID string) ([]PostPackingBox, error) {
	const maxPages = 20
	var request struct {
		ShopID string `json:"shop_id"`
		Page   int    `json:"page,omitempty"`
		Count  int    `json:"count,omitempty"`
	}
	request.ShopID = shopID
	boxes := []PostPackingBox{}
	seen := make(map[int]struct{})
	var total int
	for page := 1; page <= maxPages; page++ {
		entries, err := c.Call(ctx, token, postPackingBoxesPath, request)
		if err != nil {
			return nil, err
		}
		var result struct {
			List []struct {
				ID       int    `json:"pk"`
				Title    string `json:"title"`
				LengthCm int    `json:"length"`
				WidthCm  int    `json:"width"`
				HeightCm int    `json:"height"`
			} `json:"list"`
			Page       int  `json:"page"`
			Count      int  `json:"count"`
			TotalCount *int `json:"total_count"`
		}
		if err := json.Unmarshal(entries, &result); err != nil || result.List == nil ||
			result.Page != page || result.TotalCount == nil || *result.TotalCount < 0 ||
			result.Count < len(result.List) {
			return nil, errors.New("tapin: invalid Post packing box page")
		}
		if page == 1 {
			total = *result.TotalCount
		}
		if *result.TotalCount != total || len(boxes)+len(result.List) > total ||
			(len(result.List) == 0 && len(boxes) < total) {
			return nil, errors.New("tapin: inconsistent Post packing box page")
		}
		for _, b := range result.List {
			if b.ID <= 0 || strings.TrimSpace(b.Title) == "" || b.LengthCm < 0 || b.WidthCm < 0 || b.HeightCm < 0 {
				return nil, errors.New("tapin: invalid Post packing box entry")
			}
			if _, exists := seen[b.ID]; exists {
				return nil, errors.New("tapin: duplicate Post packing box ID")
			}
			seen[b.ID] = struct{}{}
			boxes = append(boxes, PostPackingBox(b))
		}
		if len(boxes) == total {
			return boxes, nil
		}
		request.Page = page + 1
		request.Count = result.Count
	}
	return nil, errors.New("tapin: Post packing box page limit exceeded")
}
