package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/domain"
	"github.com/google/uuid"
)

func testTemplatePolicy() templatePolicy {
	return templatePolicy{
		storeID: "shop-one", limits: contentpolicy.DefaultLimits(),
		scope: func(kind, value string) bool {
			return (kind == "product" && value == "p-1") || (kind == "category" && value == "کیف")
		},
	}
}

func TestTemplatePolicyAcceptsScopedChoicesAndCompactSections(t *testing.T) {
	policy := testTemplatePolicy()
	imageURL := "/static/uploads/stores/" + storeMediaPrefix(policy.storeID) + uuid.NewString() + ".webp"
	cfg := json.RawMessage(`{"accentColor":"#AAf0e2",
		"sections":[{"key":"hero","enabled":false,"label":"قهرمان","toggleable":true,"orderable":true,"defaultEnabled":true,"selfHidesWhenEmpty":true},{"key":"products","enabled":true}],
		"custom":{"heroAutoplay":false,"heroIntervalSeconds":5,"heroTitle":"` + strings.Repeat("🎁", 60) + `","lookbookLink":"","heroCtaLink":"page:about",
		    "heroSlides":[{"image":"` + imageURL + `","title":"تازه","link":"product:p-1"},{"subtitle":"تخفیف","link":"category:کیف"}],
			"banners":[{"image":"/templates/fashion/categories.webp","link":"#products"}],
			"categoryOverrides":[{"slug":"کیف","label":"کیف‌ها","collectionLink":"page:products","image":""}]},
		"templateProfiles":{"tpl-fashion-1":{"custom":{"heroCtaLink":"page:home","heroImage":"/templates/fashion/hero.webp"}}}}`)
	out := string(policy.clean(cfg, "tpl-modern-1", true))
	if policy.invalid {
		t.Fatalf("rejected valid template %s", out)
	}
	for _, must := range []string{imageURL, `"heroAutoplay":false`, `"heroIntervalSeconds":5`, `"link":"category:کیف"`, `"link":"product:p-1"`, `"collectionLink":"page:products"`, `"lookbookLink":""`, `"templateProfiles"`, `"sections":[{"key":"hero","enabled":false},{"key":"products","enabled":true}]`} {
		if !strings.Contains(out, must) {
			t.Errorf("missing %q in %s", must, out)
		}
	}
	public := team05PublicStoreView(&domain.Store{
		ID: policy.storeID, OwnerType: "dropshipper", TemplateID: "tpl-modern-1", TemplateConfig: cfg, ActiveProductIDs: []string{},
	})
	if strings.Contains(string(public.TemplateConfig), "templateProfiles") || strings.Contains(string(public.TemplateConfig), "product:p-1") || !strings.Contains(string(public.TemplateConfig), imageURL) {
		t.Fatalf("unexpected public document %s", public.TemplateConfig)
	}
}

func TestTemplatePolicyScopesLogoAndAllowsExplicitRemoval(t *testing.T) {
	p := testTemplatePolicy()
	owned := "/static/uploads/stores/" + storeMediaPrefix(p.storeID) + uuid.NewString() + ".webp"
	other := "/static/uploads/stores/" + storeMediaPrefix("other") + uuid.NewString() + ".webp"
	for _, path := range []string{owned, "", other, "/templates/fashion/hero.webp", "/static/uploads/products/test.webp", "https://example.test/logo.webp"} {
		p := testTemplatePolicy()
		config, _ := json.Marshal(map[string]any{"custom": map[string]string{"logo": path}})
		got := p.clean(config, "tpl-modern-1", true)
		public := team05PublicStoreView(&domain.Store{ID: p.storeID, OwnerType: "dropshipper", TemplateConfig: config})
		if path == owned || path == "" {
			if p.invalid || string(got) != string(config) || string(public.TemplateConfig) != string(config) {
				t.Errorf("failed to keep store logo %q on write or read", path)
			}
		} else if !p.invalid || strings.Contains(string(public.TemplateConfig), `"logo"`) {
			t.Errorf("untrusted logo %q accepted on write or surfaced on read", path)
		}
	}
}

func TestTemplatePolicyRejectsUnscopedLinksAndUntrustedFields(t *testing.T) {
	cases := []string{
		`{"custom":{"heroTitle":"` + strings.Repeat("ژ", 61) + `"}}`,
		`{"custom":{"heroCtaText":"` + strings.Repeat("ژ", 26) + `"}}`,
		`{"custom":{"heroCtaLink":"https://example.org"}}`,
		`{"custom":{"announcementLink":"//evil.test"}}`,
		`{"custom":{"heroSlides":[{"image":"data:image/svg+xml,test"}]}}`,
		`{"custom":{"heroSlides":[{"link":"/store/other/product/p-1"}]}}`,
		`{"custom":{"heroSlides":[{"link":"product:p-2"}]}}`,
		`{"custom":{"heroSlides":[{"title":"0912 1111111"}]}}`,
		`{"custom":{"banners":[{"image":"/static/uploads/products/elsewhere.webp"}]}}`,
		`{"custom":{"heroImage":"/static/uploads/stores/` + storeMediaPrefix("other") + uuid.NewString() + `.webp"}}`,
		`{"custom":{"categoryOverrides":[{"slug":"other"}]}}`,
		`{"custom":{"categoryOverrides":[{"slug":"کیف","collectionLink":"category:all"}]}}`,
		`{"custom":{"heroIntervalSeconds":4}}`,
		`{"custom":{"heroIntervalSeconds":"3"}}`,
		`{"custom":{"heroAutoplay":"true"}}`,
		`{"custom":{"categoriesCount":13}}`,
		`{"custom":{"featuredCount":1.5}}`,
		`{"custom":{"heroTitle":{"html":"<script>"}}}`,
		`{"custom":{"heroSlides":[{"image":"","onclick":"evil()"}]}}`,
		`{"custom":{"contactPhone":"123"}}`,
		`{"custom":{"contactInstagram":"shop"}}`,
		`{"custom":{"aboutText":"hello"}}`,
		`{"custom":{"testimonials":[]}}`,
		`{"custom":{"faqItems":[{"q":"free","a":"text"}]}}`,
		`{"custom":{"trustItems":[{}]}}`,
		`{"custom":{"css":"color:red"}}`,
		`{"custom":{"js":"alert(1)"}}`,
		`{"sections":[{"key":"products","enabled":{},"html":"<b>hi</b>"}]}`,
		`{"sections":{"evil":true}}`,
		`{"templateProfiles":{"tpl-tech-1":{"custom":{"heroCtaLink":"javascript:alert(1)"}}}}`,
		`{"templateProfiles":{"tpl-tech-1":{"templateProfiles":{}}}}`,
		`{"accentColor":"#12345g"}`, `{"style":"body {}"}`, `[]`, `null`,
	}
	for _, raw := range cases {
		p := testTemplatePolicy()
		p.clean(json.RawMessage(raw), "tpl-modern-1", true)
		if !p.invalid {
			t.Errorf("accepted %s", raw)
		}
	}
}

func TestLegacyTemplatePolicyCleansNestedDataAndCanBeSaved(t *testing.T) {
	p := testTemplatePolicy()
	legacy := json.RawMessage(`{"accentColor":"url(bad)","custom":{"heroTitle":"تخفیف","contactPhone":"bad","testimonials":[{"name":"bad"}],
		"heroSlides":[{"image":"https://bad/","link":"//bad","subtitle":"تازه"}]},
		"templateProfiles":{"tpl-tech-1":{"custom":{"heroCtaText":"مشاهده","aboutTitle":"bad","contactInstagram":"bad"}}}}`)
	clean := p.clean(legacy, "tpl-modern-1", true)
	next := testTemplatePolicy()
	next.clean(clean, "tpl-modern-1", true)
	if next.invalid || strings.Contains(string(clean), "bad") || !strings.Contains(string(clean), "تخفیف") ||
		!strings.Contains(string(clean), "مشاهده") || !strings.Contains(string(clean), "تازه") {
		t.Fatalf("unexpected cleaned document %s", clean)
	}
}

func TestAdminContentPolicySettingsAndDestinations(t *testing.T) {
	limits := contentpolicy.DefaultLimits()
	if !validSiteContentPatch(map[string]string{"storefrontLimits.bannerTitle": "11", "footer.about_text": "معرفی"}, limits) {
		t.Error("rejected valid settings")
	}
	for _, bad := range []map[string]string{
		{"storefrontLimits.unknown": "10"}, {"storefrontLimits.longDescription": "0"}, {"storefrontLimits.button": "200"},
		{"footer.about_text": "<b>untrusted</b>"}, {"footer.link_about": "https://other.invalid"}, {"htmlCodeSnippet": "<iframe>"}} {
		if validSiteContentPatch(bad, limits) {
			t.Errorf("accepted %v", bad)
		}
	}
	if !validStaticContent("faq", `[{"q":"خرید","a":"توضیحات"}]`, limits) {
		t.Fatal("valid FAQ unexpectedly rejected")
	}
	for _, raw := range []string{`null`, `[{"q":"empty","a":" "}]`, `[{"q":"q","a":"<b>answer</b>"}]`, `[{"q":"q","a":"a","link":"other"}]`} {
		if validStaticContent("faq", raw, limits) {
			t.Errorf("accepted FAQ %s", raw)
		}
	}
	for _, raw := range []string{"", "/", "#products-section", "/product/id-1", "/catalog?category=test", "/?category=کیف", "/faq"} {
		if !validCentralDestination(raw) {
			t.Errorf("rejected %s", raw)
		}
	}
	for _, raw := range []string{"#arbitrary", "#products-section?foo=1", "//othershop", "/store/other", "https://evil", "/catalog?category=foo&other=1", "/?category=%2F%2Fhost", "/product/../test", "/product/no?storeSlug=other", "javascript:alert(1)"} {
		if validCentralDestination(raw) {
			t.Errorf("accepted %s", raw)
		}
	}
}

func TestAdminContentPolicyRetainsOnlySupportedHomepageSettings(t *testing.T) {
	okConfig := json.RawMessage(`{"productIds":["p-1"],"storeIds":["store-1"],"bannerIds":["banner-2"],"categorySlug":"کیف","limit":10,"offset":1,"index":0,"surface":"tinted","layout":"double","productLayout":"grid","storeLayout":"rail","bannerLayout":"wide"}`)
	if _, ok := cleanHomepageConfig(okConfig); !ok {
		t.Fatal("supported settings rejected")
	}
	for _, invalid := range []string{`"html":"<script>"`, `"bannerIds":["https://invalid"]`, `"surface":"url(bad)"`, `"storeIds":["one","one"]`, `"limit":1.5`, `"categorySlug":"//invalid"`} {
		raw := json.RawMessage(`{"layout":"quad",` + invalid + `}`)
		if got, ok := cleanHomepageConfig(raw); ok || string(got) != `{"layout":"quad"}` {
			t.Errorf("unsafe setting %s yielded %s", invalid, got)
		}
	}
}

func TestRejectUnknownContentRequestFields(t *testing.T) {
	for _, raw := range []string{`{"title":"ok","htmlCodeSnippet":"<script>"}`, `{"title":"one"}{"title":"two"}`, `{"css":"body {}"}`} {
		var input struct {
			Title string `json:"title"`
		}
		w := httptest.NewRecorder()
		if decodeContentInput(w, httptest.NewRequest(http.MethodPost, "/", strings.NewReader(raw)), &input, false) || w.Code != http.StatusBadRequest {
			t.Fatalf("accepted %s", raw)
		}
	}
}

func TestProposalMediaHandlesAliasesAndVariantCorrections(t *testing.T) {
	for _, raw := range []string{
		`{"imageUrl":"https://other.invalid/image.webp"}`, `{"image_url":"data:image/png;base64,abc"}`,
		`{"imageUrls":["/static/uploads/products/a.webp","//evil"]}`,
		`{"variants":[{"images":["/static/uploads/products/../banner.webp"]}]}`,
		`{"/variants/1/images/0":"http://x"}`, `{"/imageUrl":"https://x"}`,
	} {
		var input map[string]any
		if err := json.Unmarshal([]byte(raw), &input); err != nil {
			t.Fatal(err)
		}
		if validProposalMedia(input) {
			t.Errorf("accepted %s", raw)
		}
	}
	if !validProposalMedia(map[string]any{"imageUrl": "", "imageUrls": []any{"/static/uploads/products/new.webp"}, "/variants/1/images/0": "/static/uploads/products/new.webp"}) {
		t.Error("rejected local upload")
	}
}

func TestModernTemplateAssetsAndShoppingPoints(t *testing.T) {
	policy := testTemplatePolicy()
	raw := json.RawMessage(`{"custom":{"heroImage":"/templates/modern/hero.webp","heroMobileImage":"/templates/modern/mobile.webp","storyPhoto":"/templates/modern/about.webp","banners":[{"image":"/templates/modern/glasses.webp"},{"image":"/templates/modern/travel.webp"}],"lookbookImage":"/templates/modern/look.webp","pins":[{"link":"product:p-1","x":"41","y":"63"}],"picks":[{"link":"product:p-1"}]}}`)
	cleaned := policy.clean(raw, "tpl-modern-1", true)
	if policy.invalid || !strings.Contains(string(cleaned), `"x":"41"`) || !strings.Contains(string(cleaned), `"heroMobileImage"`) {
		t.Fatalf("modern fields lost: %s", cleaned)
	}
	for _, bad := range []string{
		`{"pins":[{"link":"product:p-1","x":"101","y":"44"}]}`,
		`{"pins":[{"link":"page:home","x":"24","y":"44"}]}`,
		`{"pins":[{"link":"product:outside","x":"24","y":"44"}]}`,
		`{"picks":[{"link":"product:outside"}]}`,
		`{"heroMobileImage":"/templates/modern/../unknown.webp"}`,
		`{"heroMobileImage":"https://other.invalid/banner.webp"}`,
		`{"heroSlides":[{"mobileImage":"data:fake"}]}`,
	} {
		p := testTemplatePolicy()
		p.clean(json.RawMessage(`{"custom":`+bad+`}`), "tpl-modern-1", true)
		if !p.invalid {
			t.Fatalf("accepted %s", bad)
		}
	}
}

func TestTechTemplateImages(t *testing.T) {
	policy := testTemplatePolicy()
	raw := json.RawMessage(`{"custom":{"heroImage":"/templates/tech/hero.webp","heroMobileImage":"/templates/tech/mobile.webp","storyPhoto":"/templates/tech/about.webp","loginPhoto":"/templates/tech/login.webp","banners":[{"image":"/templates/tech/headset.webp"},{"image":"/templates/tech/keyboard.webp"}]}}`)
	cleaned := policy.clean(raw, "tpl-tech-1", true)
	if policy.invalid || strings.Count(string(cleaned), "/templates/tech/") != 6 {
		t.Fatalf("tech defaults lost: %s", cleaned)
	}
}
