package main

import (
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/tapin"
	"strings"
)

func quotedLines(plan repository.QuotedParcel, lines []repository.SupplierOrderLine) []repository.SupplierOrderLine {
	out := make([]repository.SupplierOrderLine, 0, len(plan.Items))
	for _, item := range plan.Items {
		found := false
		for _, l := range lines {
			if item.Product != l.ProductID || item.Variant != l.VariantID || plan.Origin != "supplier-warehouse:"+l.OriginWarehouseID {
				continue
			}
			l.WeightGrams, l.Quantity, l.FinalUnitPrice = item.Weight, item.Quantity, item.Value
			out = append(out, l)
			found = true
			break
		}
		if !found {
			return nil
		}
	}
	return out
}
func postGoods(lines []repository.SupplierOrderLine, packaging int) ([]tapin.PostProduct, bool) {
	var goods []shippingQuoteLine
	for _, l := range lines {
		if l.WeightGrams <= 0 {
			return nil, false
		}
		goods = append(goods, shippingQuoteLine{Quantity: l.Quantity, WeightG: l.WeightGrams, UnitPriceToman: l.FinalUnitPrice})
	}
	products, total, _, err := checkedTapinGoods(goods)
	if err != nil || total <= 0 || total+int64(packaging) > 30000 {
		return nil, false
	}
	var post []tapin.PostProduct
	for i, p := range products {
		l := lines[i]
		title := []rune(strings.TrimSpace(l.Title + " " + l.VariantName + " " + l.VariantSPNC))
		post = append(post, tapin.PostProduct{Count: p.Count, Price: p.AmountPerCount, Weight: p.WeightPerCount, Title: string(title[:min(len(title), 100)])})
	}
	return post, true
}
