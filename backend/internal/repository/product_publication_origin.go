package repository

import (
	"context"
	"strings"
)

type publicationWarehouseOption struct {
	ID        string `json:"id"`
	Name      string `json:"name"`
	CityName  string `json:"cityName"`
	isDefault bool
}

func publicationWarehouseOptions(ctx context.Context, q productRegistryQuery, supplierID string) ([]publicationWarehouseOption, error) {
	rows, err := q.QueryContext(ctx, `
		SELECT id, name, city_name, is_default
		FROM supplier_warehouses
		WHERE supplier_id=$1 AND is_active
		ORDER BY name, id`, supplierID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	options := []publicationWarehouseOption{}
	for rows.Next() {
		var option publicationWarehouseOption
		if err := rows.Scan(&option.ID, &option.Name, &option.CityName, &option.isDefault); err != nil {
			return nil, err
		}
		options = append(options, option)
	}
	return options, rows.Err()
}

func publicationDeclaresStock(data map[string]interface{}) bool {
	if IsProductV2(data) {
		variants, _ := data["variants"].([]interface{})
		for _, entry := range variants {
			variant, _ := entry.(map[string]interface{})
			if stock, _ := jsonNumber(variant["stock"]); stock > 0 {
				return true
			}
		}
		return false
	}

	seen := map[string]bool{}
	for _, variant := range parseProposedVariants(data) {
		if variant.Name == "" || seen[variant.Name] || (data["productType"] == "variable" && isReservedDefaultVariantName(variant.Name)) {
			continue
		}
		seen[variant.Name] = true
		if variant.Stock > 0 {
			return true
		}
	}
	if len(seen) > 0 || data["productType"] == "variable" {
		return false
	}
	stock, ok := jsonNumber(data["stock"])
	return !ok || stock < 0 || stock >= 1
}

func publicationWarehouseNeedsLookup(data map[string]interface{}) bool {
	rawSource := data["supplierWarehouseId"]
	source, ok := rawSource.(string)
	return (rawSource != nil && !ok) || strings.TrimSpace(source) != "" || publicationDeclaresStock(data)
}

func choosePublicationWarehouse(data map[string]interface{}, options []publicationWarehouseOption, selected string) (string, error) {
	rawSource := data["supplierWarehouseId"]
	source, isString := rawSource.(string)
	source = strings.TrimSpace(source)
	var validSelection, reviewedOrigin, defaultOrigin string
	for _, option := range options {
		switch {
		case option.ID == source:
			reviewedOrigin = option.ID
		case option.ID == selected:
			validSelection = option.ID
		}
		if option.isDefault {
			defaultOrigin = option.ID
		}
	}
	if reviewedOrigin != "" {
		if selected != "" && selected != reviewedOrigin {
			return "", ErrPublicationWarehouseUnavailable
		}
		return reviewedOrigin, nil
	}
	if selected != "" {
		if validSelection == "" {
			return "", ErrPublicationWarehouseUnavailable
		}
		return validSelection, nil
	}
	if source != "" || (rawSource != nil && !isString) {
		return "", ErrPublicationWarehouseUnavailable
	}
	if !publicationDeclaresStock(data) {
		return "", nil
	}
	if defaultOrigin != "" {
		return defaultOrigin, nil
	}
	if len(options) == 1 {
		return options[0].ID, nil
	}
	return "", ErrPublicationWarehouseUnavailable
}
