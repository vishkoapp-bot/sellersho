package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestFinanceAdjustmentPageResponseUsesStableCamelCaseFields(t *testing.T) {
	createdAt := time.Date(2026, 12, 11, 7, 30, 0, 0, time.UTC)
	payload := financeAdjustmentPageResponse([]financeAdjustmentRecord{
		{
			ID: "ADJ-1", TargetKind: "supplier", TargetID: "sup-1",
			Direction: "debit", Amount: 125000, Reason: "اصلاح موجودی",
			Operator: "admin-1", CreatedAt: createdAt,
		}}, true, 1)
	raw, err := json.Marshal(payload)
	if err != nil {
		t.Fatal(err)
	}
	var got struct {
		Success     bool                     `json:"success"`
		Adjustments []map[string]interface{} `json:"adjustments"`
		HasMore     bool                     `json:"hasMore"`
		Limit       int                      `json:"limit"`
	}
	if err := json.Unmarshal(raw, &got); err != nil {
		t.Fatal(err)
	}
	if !got.Success || !got.HasMore || got.Limit != 1 || len(got.Adjustments) != 1 {
		t.Fatalf("unexpected page envelope: %s", raw)
	}
	row := got.Adjustments[0]
	for key, want := range map[string]interface{}{
		"id": "ADJ-1", "targetKind": "supplier", "targetId": "sup-1",
		"direction": "debit", "amount": float64(125000),
		"reason": "اصلاح موجودی", "operator": "admin-1",
		"createdAt": createdAt.Format(time.RFC3339),
	} {
		if row[key] != want {
			t.Errorf("field %s = %#v, want %#v", key, row[key], want)
		}
	}
}

func TestFinanceAdjustmentsListReadsAuditRows(t *testing.T) {
	db := openFinanceHTTPDB(t)
	createdAt := time.Date(2026, 12, 11, 7, 30, 0, 0, time.UTC)
	if _, err := db.Exec(`INSERT INTO finance_adjustments
		(id,target_kind,target_id,direction,amount,reason,operator,created_at)
		VALUES ($1,'supplier','sup-1','debit',125000,'اصلاح موجودی','admin-1',$2)`, "ADJ-1", createdAt); err != nil {
		t.Fatal(err)
	}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/finance/adjustments?limit=1&targetKind=supplier", nil)
	res := httptest.NewRecorder()
	handleT01FinanceAdjustments(res, req, db)
	if res.Code != http.StatusOK {
		t.Fatalf("status=%d body=%s", res.Code, res.Body.String())
	}
	var body struct {
		Success     bool                     `json:"success"`
		Adjustments []map[string]interface{} `json:"adjustments"`
		HasMore     bool                     `json:"hasMore"`
	}
	if err := json.Unmarshal(res.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.Success || body.HasMore || len(body.Adjustments) != 1 || body.Adjustments[0]["id"] != "ADJ-1" {
		t.Fatalf("unexpected response: %s", res.Body.String())
	}
}
