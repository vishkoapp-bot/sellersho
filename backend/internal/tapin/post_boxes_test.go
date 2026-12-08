package tapin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPostPackingBoxesKeepsProviderIDsAndDimensions(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.Path != "/api/v2/public/order/post/packing-box/" {
			t.Errorf("unexpected lookup %s %s", r.Method, r.URL.Path)
		}
		if r.Header.Get("Authorization") != "JWT fixture-token" {
			t.Error("Post lookup must send the configured authorization value")
		}
		var request struct {
			ShopID string `json:"shop_id"`
			Page   int    `json:"page"`
			Count  int    `json:"count"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || request.ShopID != "fixture-shop" {
			t.Errorf("Post lookup did not send the configured shop ID; decode error: %v", err)
			http.Error(w, "Invalid fixture request", http.StatusBadRequest)
			return
		}
		switch request.Page {
		case 0:
			fmt.Fprint(w, `{"returns":{"status":200},"entries":{"list":[{"pk":14,"length":30,"width":20,"height":20,"title":"30*20*20 cm"}],"count":1,"page":1,"total_count":2}}`)
		case 2:
			if request.Count != 1 {
				t.Errorf("next page count = %d, want 1", request.Count)
			}
			fmt.Fprint(w, `{"returns":{"status":200},"entries":{"list":[{"pk":15,"length":35,"width":25,"height":20,"title":"35*25*20 cm"}],"count":1,"page":2,"total_count":2}}`)
		default:
			t.Errorf("unexpected Post catalogue page %d", request.Page)
		}
	}))
	t.Cleanup(server.Close)
	boxes, err := NewClient(server.URL).PostPackingBoxes(context.Background(), "JWT fixture-token", "fixture-shop")
	if err != nil {
		t.Fatal(err)
	}
	if len(boxes) != 2 || boxes[0] != (PostPackingBox{ID: 14, Title: "30*20*20 cm", LengthCm: 30, WidthCm: 20, HeightCm: 20}) || boxes[1].ID != 15 {
		t.Fatalf("unexpected Post box list: %+v", boxes)
	}
}

func TestPostPackingBoxesRejectsIncompleteOrInvalidResponse(t *testing.T) {
	fixtures := map[string]string{
		"missing list":       `{"returns":{"status":200},"entries":{"count":10,"page":1,"total_count":0}}`,
		"unrecognized box":   `{"returns":{"status":200},"entries":{"list":[{"length":30,"width":20,"height":20,"title":"30*20*20 cm"}],"count":10,"page":1,"total_count":1}}`,
		"duplicate box":      `{"returns":{"status":200},"entries":{"list":[{"pk":14,"title":"جعبه"},{"pk":14,"title":"جعبه"}],"count":10,"page":1,"total_count":2}}`,
		"unexpected page":    `{"returns":{"status":200},"entries":{"list":[{"pk":14,"title":"جعبه"}],"count":10,"page":2,"total_count":1}}`,
		"missing total":      `{"returns":{"status":200},"entries":{"list":[],"count":10,"page":1}}`,
		"provider rejection": `{"returns":{"status":332},"entries":{}}`,
	}
	for name, body := range fixtures {
		t.Run(name, func(t *testing.T) {
			boxes, err := NewClient(fixedServer(t, body).URL).PostPackingBoxes(context.Background(), "fixture-token", "fixture-shop")
			if err == nil || boxes != nil {
				t.Fatalf("expected a failed catalogue lookup, got %v, %v", boxes, err)
			}
		})
	}
}

func TestPostSuccessCodeDoesNotApplyToTipax(t *testing.T) {
	srv := fixedServer(t, `{"returns":{"status":200},"entries":{}}`)
	if err := NewClient(srv.URL).Options(context.Background(), "fixture-token", "fixture-shop"); err == nil {
		t.Fatal("Tipax lookup accepted the Post success code")
	}
}
