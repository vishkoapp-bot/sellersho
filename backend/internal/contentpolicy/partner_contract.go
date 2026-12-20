package contentpolicy

import (
	"crypto/sha256"
	"fmt"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ValidPartnerContract screens for obvious placeholders, not legal adequacy.
// Keep this in sync with isContractText in src/services/contractApi.ts.
func ValidPartnerContract(text string) bool {
	normalized := strings.Map(func(r rune) rune {
		switch {
		case r == 'ـ' || unicode.Is(unicode.Cf, r) || unicode.IsMark(r):
			return -1
		case r == 'ي':
			return 'ی'
		case r == 'ك':
			return 'ک'
		case r >= 'Ａ' && r <= 'Ｚ' || r >= 'ａ' && r <= 'ｚ':
			return unicode.ToLower(r - 0xfee0)
		default:
			return unicode.ToLower(r)
		}
	}, text)
	if strings.ContainsAny(text, "<>{}") || strings.IndexFunc(text, func(r rune) bool { return r < ' ' && r != '\n' && r != '\t' && r != '\r' }) >= 0 {
		return false
	}
	words := strings.FieldsFunc(normalized, func(r rune) bool { return !unicode.IsLetter(r) })
	distinct := make(map[string]struct{})
	for _, word := range words {
		switch word {
		case "test", "testing", "demo", "dummy", "placeholder", "draft", "sample", "todo", "tbd", "تست", "تستی", "پیشنویس":
			return false
		}
		if len(distinct) < 6 {
			distinct[word] = struct{}{}
		}
	}
	if len(distinct) < 6 {
		return false
	}
	letters := strings.Join(words, "")
	if utf8.RuneCountInString(letters) < 48 {
		return false
	}
	for _, marker := range []string{"loremipsum", "placeholder", "لورمایپسوم", "پیشنویس", "متنآزمایشی", "قراردادآزمایشی", "قراردادتستی", "متننمونه", "نمونهقرارداد", "متنقرارداددراینجا"} {
		if strings.Contains(letters, marker) {
			return false
		}
	}
	return true
}

// PartnerContractDigest binds the admin's approval to the exact party, revision
// and text. It prevents a later text-only or version-only edit inheriting approval.
func PartnerContractDigest(party string, version int, text string) string {
	return fmt.Sprintf("%x", sha256.Sum256([]byte(fmt.Sprintf("%s\n%d\n%s", party, version, text))))
}

func ApprovedPartnerContract(party string, version int, text, digest string) bool {
	return version > 0 && digest != "" && digest == PartnerContractDigest(party, version, text) && ValidPartnerContract(text)
}
