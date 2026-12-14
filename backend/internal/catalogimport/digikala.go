package catalogimport

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"sort"
	"strconv"
	"strings"
)

// ParseDigikalaProduct accepts the public v2 response shape. Optional or
// unknown fields remain in Raw; no fact is fabricated when the upstream shape
// changes.
func ParseDigikalaProduct(raw []byte) (Product, error) {
	var root map[string]any
	if err := json.Unmarshal(raw, &root); err != nil {
		return Product{}, fmt.Errorf("decode source JSON: %w", err)
	}
	payload := asMap(root["data"])
	m := asMap(payload["product"])
	if m == nil {
		m = asMap(root["product"])
	}
	if m == nil {
		return Product{}, errors.New("source response has no product object")
	}
	id := first(scalar(m["id"]), scalar(m["product_id"]))
	title := first(scalar(m["title_fa"]), scalar(m["title"]), scalar(m["title_en"]))
	if id == "" || title == "" {
		return Product{}, errors.New("source product is missing ID or title")
	}
	p := Product{
		SourceProductID: id, SourceURL: "https://www.digikala.com/product/dkp-" + url.PathEscape(id) + "/",
		Title: title, Brand: first(nested(m, "brand", "title_fa"), nested(m, "brand", "title")),
		Description:    first(nested(m, "review", "description"), scalar(m["description"])),
		Specifications: specs(m["specifications"]), ImageURLs: images(m["images"]), Raw: append(json.RawMessage(nil), raw...),
	}
	if n, ok := num(m["category_id"]); ok {
		i := int(n)
		p.SourceCategory = &i
	}
	if uri := nested(m, "url", "uri"); strings.HasPrefix(uri, "/") {
		p.SourceURL = "https://www.digikala.com" + uri
	}
	p.Price, p.PriceCurrency = price(asMap(m["default_variant"]), m)
	p.Variants = variants(m)
	if err := p.Validate(); err != nil {
		return Product{}, err
	}
	return p, nil
}

func variants(p map[string]any) []Variant {
	items := firstSlice(p, "variants", "color_variants")
	out := make([]Variant, 0, len(items))
	seen := map[string]bool{}
	for _, item := range items {
		m := asMap(item)
		if m == nil {
			continue
		}
		id := first(scalar(m["id"]), scalar(m["variant_id"]), scalar(m["seller_variant_id"]))
		if id == "" || seen[id] {
			continue
		}
		seen[id] = true
		attrs := variantAttrs(m)
		title := first(scalar(m["title"]), scalar(m["title_fa"]), joinAttrs(attrs))
		pr, unit := price(asMap(m["price"]), m)
		raw, _ := json.Marshal(m)
		out = append(out, Variant{SourceVariantID: id, Title: title, Attributes: attrs, ImageURL: first(nested(m, "image", "url"), scalar(m["image_url"])), Price: pr, PriceCurrency: unit, Available: boolValue(m, "is_available", "available", "has_selling_stock"), Raw: raw})
	}
	return out
}

func variantAttrs(m map[string]any) map[string]string {
	out := map[string]string{}
	if c := asMap(m["color"]); c != nil {
		if v := first(scalar(c["title"]), scalar(c["title_fa"]), scalar(c["name"])); v != "" {
			out["رنگ"] = v
		}
	}
	for k, v := range asMap(m["attributes"]) {
		if value := scalar(v); value != "" {
			out[k] = value
		}
	}
	return out
}
func specs(v any) map[string]string {
	out := map[string]string{}
	for _, section := range asSlice(v) {
		s := asMap(section)
		heading := first(scalar(s["title"]), scalar(s["title_fa"]))
		for _, attr := range asSlice(s["attributes"]) {
			a := asMap(attr)
			key := first(scalar(a["title"]), scalar(a["name"]))
			value := scalar(a["value"])
			if key != "" && value != "" {
				if heading != "" {
					key = heading + " • " + key
				}
				out[key] = value
			}
		}
	}
	return out
}
func images(v any) []string {
	m := asMap(v)
	urls := append(imageURLs(m["main"]), imageListURLs(m["list"])...)
	seen := map[string]bool{}
	out := make([]string, 0, len(urls))
	for _, s := range urls {
		u, e := url.Parse(strings.TrimSpace(s))
		if e == nil && u.Scheme == "https" && isDigikalaHost(u.Hostname()) && !seen[u.String()] {
			seen[u.String()] = true
			out = append(out, u.String())
		}
	}
	return out
}
func imageListURLs(v any) []string {
	var out []string
	for _, x := range asSlice(v) {
		out = append(out, imageURLs(x)...)
	}
	return out
}
func imageURLs(v any) []string {
	if m := asMap(v); m != nil {
		return imageURLs(m["url"])
	}
	var out []string
	for _, x := range asSlice(v) {
		out = append(out, imageURLs(x)...)
	}
	if s := scalar(v); s != "" {
		out = append(out, s)
	}
	return out
}
func price(primary map[string]any, fallback map[string]any) (*int64, string) {
	for _, m := range []map[string]any{asMap(primary["price"]), primary, asMap(fallback["price"]), fallback} {
		for _, k := range []string{"selling_price", "price", "rrp_price"} {
			if v, ok := num(m[k]); ok {
				return &v, first(scalar(m["currency"]), scalar(m["currency_code"]))
			}
		}
	}
	return nil, ""
}

func asMap(v any) map[string]any { m, _ := v.(map[string]any); return m }
func asSlice(v any) []any        { s, _ := v.([]any); return s }
func scalar(v any) string {
	switch x := v.(type) {
	case string:
		return strings.TrimSpace(x)
	case float64:
		return strconv.FormatInt(int64(x), 10)
	case json.Number:
		return x.String()
	case int:
		return strconv.Itoa(x)
	case int64:
		return strconv.FormatInt(x, 10)
	}
	return ""
}
func num(v any) (int64, bool) {
	s := scalar(v)
	n, e := strconv.ParseInt(s, 10, 64)
	return n, e == nil
}
func nested(m map[string]any, keys ...string) string {
	var v any = m
	for _, k := range keys {
		v = asMap(v)[k]
	}
	return scalar(v)
}
func first(v ...string) string {
	for _, s := range v {
		if strings.TrimSpace(s) != "" {
			return strings.TrimSpace(s)
		}
	}
	return ""
}
func firstSlice(m map[string]any, keys ...string) []any {
	for _, k := range keys {
		if v := asSlice(m[k]); v != nil {
			return v
		}
	}
	return nil
}
func boolValue(m map[string]any, keys ...string) *bool {
	for _, k := range keys {
		if v, ok := m[k].(bool); ok {
			return &v
		}
	}
	return nil
}
func joinAttrs(m map[string]string) string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]string, 0, len(keys))
	for _, k := range keys {
		out = append(out, m[k])
	}
	return strings.Join(out, " / ")
}
