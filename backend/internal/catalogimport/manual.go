package catalogimport

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/url"
	"strings"
)

// ParseManualDigikalaProduct turns a reviewed, human-entered capture from a
// public Digikala product page into the same immutable source record used by
// the API-response importer. It deliberately accepts only Digikala-hosted
// media and keeps the complete reviewed capture as provenance.
func ParseManualDigikalaProduct(raw []byte) (Product, error) {
	var capture manualProductCapture
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&capture); err != nil {
		return Product{}, fmt.Errorf("decode manual source capture: %w", err)
	}

	p := Product{
		SourceProductID: strings.TrimSpace(capture.SourceProductID),
		SourceURL:       strings.TrimSpace(capture.SourceURL),
		SourceCategory:  capture.SourceCategory,
		Title:           strings.TrimSpace(capture.Title),
		Brand:           strings.TrimSpace(capture.Brand),
		Description:     strings.TrimSpace(capture.Description),
		ImageURLs:       make([]string, 0, len(capture.Images)),
		Specifications:  trimSpecifications(capture.Specifications),
		Raw:             append(json.RawMessage(nil), raw...),
	}
	if capture.Price.Amount != nil {
		p.Price = capture.Price.Amount
		p.PriceCurrency = strings.TrimSpace(capture.Price.Currency)
	}
	for _, image := range capture.Images {
		image, err := validatedDigikalaImage(image)
		if err != nil {
			return Product{}, err
		}
		p.ImageURLs = append(p.ImageURLs, image)
	}
	for _, sourceVariant := range capture.Variants {
		variantRaw, err := json.Marshal(sourceVariant)
		if err != nil {
			return Product{}, fmt.Errorf("encode manual source variant: %w", err)
		}
		variant := Variant{
			SourceVariantID: strings.TrimSpace(sourceVariant.SourceVariantID),
			Title:           strings.TrimSpace(sourceVariant.Title),
			Attributes:      trimSpecifications(sourceVariant.Attributes),
			Available:       sourceVariant.Available,
			Raw:             variantRaw,
		}
		if sourceVariant.Price.Amount != nil {
			variant.Price = sourceVariant.Price.Amount
			variant.PriceCurrency = strings.TrimSpace(sourceVariant.Price.Currency)
		}
		if strings.TrimSpace(sourceVariant.ImageURL) != "" {
			variant.ImageURL, err = validatedDigikalaImage(sourceVariant.ImageURL)
			if err != nil {
				return Product{}, err
			}
		}
		p.Variants = append(p.Variants, variant)
	}
	if err := p.Validate(); err != nil {
		return Product{}, err
	}
	if _, err := PriceToman(p.Price, p.PriceCurrency); err != nil && p.Price != nil {
		return Product{}, err
	}
	for _, variant := range p.Variants {
		if _, err := PriceToman(variant.Price, variant.PriceCurrency); err != nil && variant.Price != nil {
			return Product{}, err
		}
	}
	return p, nil
}

type manualProductCapture struct {
	SourceProductID string            `json:"source_product_id"`
	SourceURL       string            `json:"source_url"`
	SourceCategory  *int              `json:"source_category_id"`
	Title           string            `json:"title"`
	Brand           string            `json:"brand"`
	Description     string            `json:"description"`
	Images          []string          `json:"images"`
	Specifications  map[string]string `json:"specifications"`
	Price           manualMoney       `json:"price"`
	Variants        []manualVariant   `json:"variants"`
}

type manualMoney struct {
	Amount   *int64 `json:"amount"`
	Currency string `json:"currency"`
}

type manualVariant struct {
	SourceVariantID string            `json:"source_variant_id"`
	Title           string            `json:"title"`
	Attributes      map[string]string `json:"attributes"`
	ImageURL        string            `json:"image_url"`
	Price           manualMoney       `json:"price"`
	Available       *bool             `json:"available"`
}

func validatedDigikalaImage(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || !isDigikalaHost(u.Hostname()) {
		return "", fmt.Errorf("source image must be an absolute Digikala HTTPS URL")
	}
	return u.String(), nil
}

func trimSpecifications(input map[string]string) map[string]string {
	if len(input) == 0 {
		return map[string]string{}
	}
	output := make(map[string]string, len(input))
	for key, value := range input {
		key, value = strings.TrimSpace(key), strings.TrimSpace(value)
		if key != "" && value != "" {
			output[key] = value
		}
	}
	return output
}
