package contentpolicy

import (
	"strings"
	"testing"
)

func TestPublishedContractRequiresCompleteTextAndExactApproval(t *testing.T) {
	const body = "روی صفحهٔ مرور، نام کالا و تصویر آن کنار هم دیده می‌شوند. در سطر بعد نام شهر و شمارهٔ سفارش نمایش داده می‌شود."
	digest := PartnerContractDigest("supplier", 3, body)
	if !ApprovedPartnerContract("supplier", 3, body, digest) {
		t.Fatal("approved text unavailable")
	}
	for _, input := range []struct {
		party        string
		version      int
		text, digest string
	}{
		{"seller", 3, body, digest},
		{"supplier", 4, body, digest},
		{"supplier", 3, body + "!", digest},
		{"supplier", 3, body, ""},
		{"supplier", 0, body, PartnerContractDigest("supplier", 0, body)},
	} {
		if ApprovedPartnerContract(input.party, input.version, input.text, input.digest) {
			t.Error("approval reused for a different revision")
		}
	}
	for _, bad := range []string{"", " ", "test", "تست", "متن آزمایشی", "متن قرارداد", "قرارداد رسمی تأمین و توزیع کالای دروپ (سند شماره ۵۰۵)",
		strings.Repeat("تست ", 50), strings.Repeat("ت", 200), "Lorem ipsum " + body, "PLACEHOLDER " + body, "پیش‌نویس قرارداد " + body,
		"ＴＥＳＴ " + body, "Te\u200cST " + body, "تـس\u200cت " + body, body + " {{نام برند}}"} {
		if ApprovedPartnerContract("supplier", 3, bad, PartnerContractDigest("supplier", 3, bad)) {
			t.Errorf("accepted placeholder %q", bad)
		}
	}
}
