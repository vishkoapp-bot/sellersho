// Package catalogimport imports externally sourced product data as reviewed
// catalogue drafts by default. A deliberately published central-catalogue
// record is still never proof of Sellersho stock.
package catalogimport

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"strings"
)

const DigikalaSource = "digikala"

var sourceIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,46}$`)

type Product struct {
	SourceProductID string
	SourceURL       string
	SourceCategory  *int
	Title           string
	Brand           string
	Description     string
	ImageURLs       []string
	Specifications  map[string]string
	Variants        []Variant
	Price           *int64
	PriceCurrency   string // IRR or IRT when supplied by the source
	Raw             json.RawMessage
}

type Variant struct {
	SourceVariantID string
	Title           string
	Attributes      map[string]string
	ImageURL        string
	Price           *int64
	PriceCurrency   string
	Available       *bool
	Raw             json.RawMessage
}

func (p Product) Validate() error {
	if !sourceIDPattern.MatchString(strings.TrimSpace(p.SourceProductID)) {
		return errors.New("source product ID must be 1–46 URL-safe characters")
	}
	if strings.TrimSpace(p.Title) == "" {
		return errors.New("source product title is required")
	}
	u, err := url.Parse(p.SourceURL)
	if err != nil || u.Scheme != "https" || !isDigikalaHost(u.Hostname()) {
		return errors.New("source product URL must be an absolute Digikala HTTPS URL")
	}
	if len(p.Raw) == 0 || !json.Valid(p.Raw) {
		return errors.New("raw source payload must be valid JSON")
	}
	seen := map[string]struct{}{}
	for _, v := range p.Variants {
		if len(v.SourceVariantID) == 0 || len(v.SourceVariantID) > 100 {
			return errors.New("source variant ID must be 1–100 characters")
		}
		if _, ok := seen[v.SourceVariantID]; ok {
			return fmt.Errorf("duplicate source variant ID %q", v.SourceVariantID)
		}
		seen[v.SourceVariantID] = struct{}{}
	}
	return nil
}

func isDigikalaHost(host string) bool {
	host = strings.ToLower(strings.TrimSpace(host))
	return host == "digikala.com" || strings.HasSuffix(host, ".digikala.com") || strings.HasSuffix(host, ".digikala.net")
}

func (p Product) ContentHash() string { sum := sha256.Sum256(p.Raw); return hex.EncodeToString(sum[:]) }

// PriceToman refuses values with no explicit unit. This prevents a 10x price
// error when a source changes its payload convention.
func PriceToman(value *int64, currency string) (*int64, error) {
	if value == nil {
		return nil, nil
	}
	if *value < 0 {
		return nil, errors.New("source price cannot be negative")
	}
	switch strings.ToUpper(strings.TrimSpace(currency)) {
	case "IRT", "TOMAN", "TOMANS":
		v := *value
		return &v, nil
	case "IRR", "RIAL", "RIALS":
		if *value%10 != 0 {
			return nil, fmt.Errorf("rial price %d cannot be converted to integral toman", *value)
		}
		v := *value / 10
		return &v, nil
	default:
		return nil, fmt.Errorf("unknown or absent source currency %q", currency)
	}
}
