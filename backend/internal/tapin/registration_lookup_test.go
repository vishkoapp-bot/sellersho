package tapin

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestTipaxLookupReadyRegistrationRequiresAnExactActiveMatch(t *testing.T) {
	isolateTapinTestBudget(t)
	const reference = "ORD-42-abcde"
	const ready = `{"uuid":"3141ee07-c9e4-49d6-b465-2f785e41ab00","manual_id":"` + reference + `","contract_code":"ba219299720ir","status":0}`
	cases := []struct {
		name, entries string
		want          bool
	}{
		{"ready", `{"list":[` + ready + `],"total_count":1}`, true},
		{"empty", `{"list":[],"total_count":0}`, false},
		{"different reference", `{"list":[{"uuid":"3141ee07-c9e4-49d6-b465-2f785e41ab00","manual_id":"other","contract_code":"ba219299720ir","status":0}]}`, false},
		{"duplicate", `{"list":[` + ready + `,` + ready + `]}`, false},
		{"partial result", `{"list":[` + ready + `],"total_count":2}`, false},
		{"cancelled", `{"list":[{"uuid":"3141ee07-c9e4-49d6-b465-2f785e41ab00","manual_id":"` + reference + `","contract_code":"ba219299720ir","status":4}]}`, false},
		{"missing status", `{"list":[{"uuid":"3141ee07-c9e4-49d6-b465-2f785e41ab00","manual_id":"` + reference + `","contract_code":"ba219299720ir"}]}`, false},
		{"missing barcode", `{"list":[{"uuid":"3141ee07-c9e4-49d6-b465-2f785e41ab00","manual_id":"` + reference + `","status":2}]}`, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodPost || r.URL.Path != "/api/v4/tipax/public/user/order/get-status/bulk/" {
					t.Errorf("unexpected provider request: %s %s", r.Method, r.URL.Path)
				}
				var input struct {
					ShopID    string   `json:"shop_id"`
					ManualIDs []string `json:"manual_ids"`
				}
				if err := json.NewDecoder(r.Body).Decode(&input); err != nil || input.ShopID != "test-shop" || len(input.ManualIDs) != 1 || input.ManualIDs[0] != reference {
					t.Errorf("lookup scope = %#v (%v)", input, err)
				}
				fmt.Fprintf(w, `{"returns":{"status":20},"entries":%s}`, tc.entries)
			}))
			defer server.Close()
			result, err := NewClient(server.URL).TipaxLookupReadyRegistration(context.Background(), "fixture", "test-shop", reference)
			if err != nil || (result != nil) != tc.want {
				t.Fatalf("lookup = %#v, %v, want verified match %v", result, err, tc.want)
			}
			if result != nil && result.ContractCode != "ba219299720ir" {
				t.Fatalf("unexpected tracking code %q", result.ContractCode)
			}
		})
	}
}
