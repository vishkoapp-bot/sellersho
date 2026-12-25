package catalogimport

import "testing"

func TestPlanImportPublishesOnlyCentralPricedRecords(t *testing.T) {
	price := int64(199900)
	p := Product{Price: &price, PriceCurrency: "IRT"}
	plan, err := planImport(p, ImportOptions{PublishFromCentralCatalog: true})
	if err != nil {
		t.Fatal(err)
	}
	if !plan.productActive || !plan.variantActive || plan.productCost != 199900 {
		t.Fatalf("central publication plan = %#v", plan)
	}
	if draft, err := planImport(p, ImportOptions{}); err != nil || draft.productActive || draft.variantActive || draft.productCost != 0 {
		t.Fatalf("draft plan = %#v, %v", draft, err)
	}

	if _, err := planImport(Product{}, ImportOptions{PublishFromCentralCatalog: true}); err == nil {
		t.Fatal("central publication accepted an unpriced item")
	}
	if cost, err := centralVariantCost(Variant{SourceVariantID: "inherits"}, plan, ImportOptions{PublishFromCentralCatalog: true}); err != nil || cost != 199900 {
		t.Fatalf("variant fallback = %d, %v", cost, err)
	}
	zero := int64(0)
	if _, err := centralVariantCost(Variant{SourceVariantID: "zero", Price: &zero, PriceCurrency: "IRT"}, plan, ImportOptions{PublishFromCentralCatalog: true}); err == nil {
		t.Fatal("central publication accepted a zero-price variant")
	}
}

func TestParseManualDigikalaProductPreservesReviewedCapture(t *testing.T) {
	raw := []byte(`{
  "source_product_id":"12456",
  "source_url":"https://www.digikala.com/product/dkp-12456/example/",
  "title":"محصول ثبت دستی",
  "brand":"برند نمونه",
  "description":"توضیحی که بازبین از صفحهٔ عمومی ثبت کرده است.",
  "images":["https://dkstatics-public.digikala.com/example/main.jpg"],
  "specifications":{"مشخصات • جنس":"پنبه"},
  "price":{"amount":199900,"currency":"IRT"},
  "variants":[{
    "source_variant_id":"12456-black",
    "title":"مشکی",
    "attributes":{"رنگ":"مشکی"},
    "price":{"amount":209900,"currency":"IRT"},
    "available":true
  }]
}`)
	p, err := ParseManualDigikalaProduct(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.SourceProductID != "12456" || p.Title != "محصول ثبت دستی" || p.Brand != "برند نمونه" {
		t.Fatalf("identity = %#v", p)
	}
	if len(p.ImageURLs) != 1 || p.ImageURLs[0] != "https://dkstatics-public.digikala.com/example/main.jpg" {
		t.Fatalf("images = %#v", p.ImageURLs)
	}
	if p.Specifications["مشخصات • جنس"] != "پنبه" || len(p.Variants) != 1 || p.Variants[0].Attributes["رنگ"] != "مشکی" {
		t.Fatalf("facts = %#v %#v", p.Specifications, p.Variants)
	}
	price, err := PriceToman(p.Price, p.PriceCurrency)
	if err != nil || price == nil || *price != 199900 {
		t.Fatalf("price = %v,%v", price, err)
	}
}

func TestParseManualDigikalaProductRejectsExternalImage(t *testing.T) {
	raw := []byte(`{
  "source_product_id":"12456",
  "source_url":"https://www.digikala.com/product/dkp-12456/example/",
  "title":"محصول ثبت دستی",
  "images":["https://example.com/image.jpg"]
}`)
	if _, err := ParseManualDigikalaProduct(raw); err == nil {
		t.Fatal("external image was accepted")
	}
}

func TestParseDigikalaProductPreservesFactsAndVariants(t *testing.T) {
	raw := []byte(`{
  "data":{"product":{
    "id":12345,"title_fa":"هدفون آزمایشی","brand":{"title_fa":"برند نمونه"},
    "url":{"uri":"/product/dkp-12345/sample/"},
    "review":{"description":"توضیح منبع"},"category_id":211,
    "images":{"main":{"url":["https://dkstatics-public.digikala.com/a.jpg"]},"list":[{"url":["https://dkstatics-public.digikala.com/b.jpg"]}]},
    "default_variant":{"price":{"selling_price":1999000,"currency":"IRR"}},
    "specifications":[{"title":"مشخصات","attributes":[{"title":"نوع اتصال","value":"بی‌سیم"}]}],
    "variants":[{"id":77,"title_fa":"مشکی","color":{"title":"مشکی"},"price":{"selling_price":2099000,"currency":"IRR"},"is_available":true}]
  }}
}`)
	p, err := ParseDigikalaProduct(raw)
	if err != nil {
		t.Fatal(err)
	}
	if p.SourceProductID != "12345" || p.Title != "هدفون آزمایشی" || p.Brand != "برند نمونه" {
		t.Fatalf("identity = %#v", p)
	}
	if p.SourceURL != "https://www.digikala.com/product/dkp-12345/sample/" {
		t.Fatalf("source URL = %s", p.SourceURL)
	}
	if len(p.ImageURLs) != 2 || p.Specifications["مشخصات • نوع اتصال"] != "بی‌سیم" {
		t.Fatalf("media/specs = %#v %#v", p.ImageURLs, p.Specifications)
	}
	if len(p.Variants) != 1 || p.Variants[0].Attributes["رنگ"] != "مشکی" || p.Variants[0].Available == nil || !*p.Variants[0].Available {
		t.Fatalf("variants = %#v", p.Variants)
	}
	price, err := PriceToman(p.Price, p.PriceCurrency)
	if err != nil || price == nil || *price != 199900 {
		t.Fatalf("price = %v,%v", price, err)
	}
}

func TestPriceTomanRejectsUnlabelledPrice(t *testing.T) {
	v := int64(1000)
	if _, err := PriceToman(&v, ""); err == nil {
		t.Fatal("unlabelled price accepted")
	}
}

func TestProductRejectsDuplicateSourceVariants(t *testing.T) {
	p := Product{SourceProductID: "1", SourceURL: "https://www.digikala.com/product/dkp-1/", Title: "x", Raw: []byte(`{}`), Variants: []Variant{{SourceVariantID: "same"}, {SourceVariantID: "same"}}}
	if err := p.Validate(); err == nil {
		t.Fatal("duplicate variant accepted")
	}
}
