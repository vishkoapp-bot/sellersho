package catalogimport

import "testing"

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
