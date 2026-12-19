package contentpolicy

import (
	"strings"
	"testing"
)

func TestSellerContentCountsUnicodeAndRejectsLinksContactsAndCode(t *testing.T) {
	for _, v := range []string{"سلام", "ساعت ۱۲:۳۰", "لباس‌های زمستانی", "۳.۵ کیلوگرم", "۲۵٪ تخفیف!", "🎁🎁", "USB-C 3.2", "لباس، کیف و کفش"} {
		if !ValidText(v, len([]rune(v))) || ValidText(v, len([]rune(v))-1) {
			t.Errorf("incorrect boundary for %q", v)
		}
	}
	for _, v := range []string{"https://example.org", "EXAMPLE.com", "www.مثال.ایران", "مثال.ایران", "eXample。net",
		"https%3A%2F%2Fhost", "example%2Ecom", "www . example", "%3Cscript%3E", "background-color:red", "function()",
		"//external.com", "javascript:alert(1)", "data:image/svg+xml", "tel:1234", "@shop", "۰۹۱۲-۱۲۳-۴۵۶۷",
		"0912 123 4567", "<b>sale</b>", "window.location='/'", "alert(1)", "body {color:red}", "url(foo)", "color: red;",
		"onerror=bad", "import('a')", "a\x00b", "x\u202ey", "foo@example.org", "http:\\example.org"} {
		if ValidText(v, 1000) {
			t.Errorf("accepted %q", v)
		}
	}
}

func TestContentPolicyLimits(t *testing.T) {
	l := DefaultLimits()
	if l.BannerTitle != 60 || l.BannerSubtitle != 140 || l.Button != 25 || l.Tagline != 80 || l.Announcement != 160 || l.ShortDescription != 300 || l.LongDescription != 1000 {
		t.Fatal(l)
	}
	for _, raw := range []string{"1.5", "-1", "0", "201", " 12", "۲", "", "2e0"} {
		if l.Set("bannerTitle", raw) {
			t.Fatalf("accepted %q", raw)
		}
	}
	if !l.Set("bannerTitle", "85") || l.BannerTitle != 85 || l.Set("unknown", "1") {
		t.Fatal(l)
	}
}

func TestLocalUploadPaths(t *testing.T) {
	for _, bad := range []string{"https://test.com/a.webp", "/static/uploads/products/../evil.webp", "//example.com/a.webp",
		"data:image/png,a", "/static/uploads/banners/a.svg", "/static/uploads/banners/a.webp?q", "/static/uploads/banners/a.webp#ok",
		"/static/uploads/banners//x.webp", "/static/uploads/banners/a%2ewebp", "/static/uploads/banners/" + strings.Repeat("x", 256) + ".webp"} {
		if UploadPath(bad, "banners") {
			t.Errorf("accepted %q", bad)
		}
	}
	if !UploadPath("/static/uploads/banners/banner-01.webp", "banners") || UploadPath("/static/uploads/products/p.webp", "banners") {
		t.Error("upload collection mismatch")
	}
}
