package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	"github.com/drup/platform/internal/contentpolicy"
)

func TestAdminContractProposalsAreNotPublishedTerms(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	defer restoreContractsAfterTest(t, db)()
	if _, err := db.Exec(`UPDATE platform_settings SET
		seller_contract_text='test', seller_contract_version=3, seller_contract_approval_digest=NULL,
		supplier_contract_text='', supplier_contract_version=5, supplier_contract_approval_digest=NULL WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	read := func(path string) map[string]any {
		t.Helper()
		res := contractRequest(t, db, http.MethodGet, path, nil)
		var data map[string]any
		if res.Code != http.StatusOK || res.Header().Get("Cache-Control") != "no-store" || json.Unmarshal(res.Body.Bytes(), &data) != nil {
			t.Fatalf("contract read failed for %s", path)
		}
		return data
	}
	admin := read("admin/settings/contracts")
	for party, want := range map[string][]string{
		"seller":   {"فروشنده", "ویترین", "قیمت پایه", "سود ناخالص", "اشتراک"},
		"supplier": {"تأمین‌کننده", "قیمت عمده", "ارسال مستقیم", "انبار مرکزی", "کنترل کیفیت"},
	} {
		proposal, _ := admin[party+"ContractProposal"].(string)
		if !contentpolicy.ValidPartnerContract(proposal) || proposal != strings.TrimSpace(proposal) || strings.Contains(proposal, "\r") {
			t.Fatalf("%s proposal is missing or fails the normal editor checks", party)
		}
		for _, topic := range append(want, "سلرشو", "تسویه", "مرجوعی", "اطلاعات", "اعتراض", "حق انصراف", "حل اختلاف") {
			if !strings.Contains(proposal, topic) {
				t.Errorf("missing %s clause for %s", topic, party)
			}
		}
		if admin[party+"ContractText"] != "" || admin[party+"ContractAvailable"] != false {
			t.Fatalf("admin read promoted %s draft to terms", party)
		}
		reject := contractRequest(t, db, http.MethodPost, "admin/settings/contracts", map[string]any{
			"party": party, "text": proposal, "expectedVersion": admin[party+"ContractVersion"], "approved": false,
		})
		if reject.Code != http.StatusBadRequest {
			t.Fatalf("unreviewed %s proposal was publishable", party)
		}
	}
	public := read("platform/contracts")
	if len(public) != 6 || public["sellerContractText"] != "" || public["supplierContractText"] != "" ||
		public["sellerContractAvailable"] != false || public["supplierContractAvailable"] != false ||
		public["sellerContractVersion"] != float64(3) || public["supplierContractVersion"] != float64(5) {
		t.Fatal("reading proposals exposed a draft or changed public state")
	}
	var sellerText, supplierText string
	if err := db.QueryRow("SELECT seller_contract_text, supplier_contract_text FROM platform_settings WHERE id=1").Scan(&sellerText, &supplierText); err != nil || sellerText != "test" || supplierText != "" {
		t.Fatal("reading proposals wrote into stored revisions")
	}
	// A stored editorial text must win even if it has no approval digest yet.
	if _, err := db.Exec("UPDATE platform_settings SET supplier_contract_text=$1 WHERE id=1", contractFixtureBody); err != nil {
		t.Fatal(err)
	}
	res := contractRequest(t, db, http.MethodPost, "admin/settings/contracts", map[string]any{
		"party": "seller", "text": admin["sellerContractProposal"], "expectedVersion": 3, "approved": true,
	})
	if res.Code != http.StatusOK {
		t.Fatalf("reviewed publication failed in fixture, HTTP %d", res.Code)
	}
	after := read("admin/settings/contracts")
	if after["sellerContractProposal"] != nil || after["supplierContractProposal"] != nil ||
		after["sellerContractText"] != admin["sellerContractProposal"] || after["supplierContractText"] != contractFixtureBody {
		t.Fatal("template replaced an editor's text")
	}
	public = read("platform/contracts")
	if len(public) != 6 || public["sellerContractVersion"] != float64(4) || public["sellerContractText"] != admin["sellerContractProposal"] ||
		public["supplierContractText"] != "" || public["supplierContractAvailable"] != false {
		t.Fatal("publishing one contract must not publish the other")
	}
}
