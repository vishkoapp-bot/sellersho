package main

import (
	"sort"
	"strconv"

	"github.com/drup/platform/internal/tapin"
)

type space [3]int

// Place whole units in disjoint rectangular spaces. Try all rotations and
// cut three non-overlapping residual spaces. A failed heuristic can require
// another parcel, but can never certify a physically impossible fit.
func place(spaces []space, d space) ([]space, bool) {
	a, b, c := d[0], d[1], d[2]
	for i, s := range spaces {
		for _, p := range [...]space{{a, b, c}, {a, c, b}, {b, a, c}, {b, c, a}, {c, a, b}, {c, b, a}} {
			x, y, z := p[0], p[1], p[2]
			if x > s[0] || y > s[1] || z > s[2] {
				continue
			}
			spaces = append(spaces[:i], spaces[i+1:]...)
			for _, r := range [...]space{{s[0] - x, s[1], s[2]}, {x, s[1] - y, s[2]}, {x, y, s[2] - z}} {
				if r[0] > 0 && r[1] > 0 && r[2] > 0 {
					spaces = append(spaces, r)
				}
			}
			return spaces, true
		}
	}
	return spaces, false
}

func warehouseBox(lines []shippingQuoteLine, boxes []tapin.Box, limit int) (tapin.Box, error) {
	rest := append([]shippingQuoteLine(nil), lines...)
	units := 0
	for _, x := range rest {
		if x.WeightG <= 0 || x.LengthMM <= 0 || x.WidthMM <= 0 || x.HeightMM <= 0 {
			return tapin.Box{}, &tapinQuoteError{Message: "وزن یا ابعاد یکی از کالاها ثبت نشده است. برای تکمیل مشخصات با فروشگاه تماس بگیرید."}
		}
		if x.WeightG > 30000 || max(x.LengthMM, x.WidthMM, x.HeightMM) > 10000 || x.Quantity <= 0 || x.Quantity > 1000-units {
			return tapin.Box{}, errNoFit
		}
		units += x.Quantity
	}
	volume := func(x shippingQuoteLine) int64 { return int64(x.LengthMM) * int64(x.WidthMM) * int64(x.HeightMM) }
	sort.SliceStable(rest, func(i, j int) bool {
		a, b := rest[i], rest[j]
		if volume(a) != volume(b) {
			return volume(a) > volume(b)
		}
		if a.ProductID != b.ProductID {
			return a.ProductID < b.ProductID
		}
		return a.VariantID < b.VariantID
	})
	var usable []tapin.Box
	for _, b := range boxes {
		if b.IsActive && b.ID != "" && min(b.LengthCm, b.WidthCm, b.HeightCm) > 0 && max(b.LengthCm, b.WidthCm, b.HeightCm) <= 1000 && !(limit == 6000 && b.MaxWeightGrams != nil && *b.MaxWeightGrams > 0 && *b.MaxWeightGrams < 1000) {
			usable = append(usable, b)
		}
	}
	sort.SliceStable(usable, func(i, j int) bool {
		a, b := usable[i], usable[j]
		if a.VolumeCm3() != b.VolumeCm3() {
			return a.VolumeCm3() < b.VolumeCm3()
		}
		if a.Sort != b.Sort {
			return a.Sort < b.Sort
		}
		return a.ID < b.ID
	})
	for _, box := range usable {
		remaining := limit
		if box.MaxWeightGrams != nil && *box.MaxWeightGrams > 0 {
			remaining = min(remaining, *box.MaxWeightGrams)
		}
		free := []space{{box.LengthCm * 10, box.WidthCm * 10, box.HeightCm * 10}}
		fits := true
	pack:
		for _, line := range rest {
			for n := 0; n < line.Quantity; n++ {
				remaining -= line.WeightG
				if remaining < 0 {
					fits = false
					break pack
				}
				free, fits = place(free, space{line.LengthMM, line.WidthMM, line.HeightMM})
				if !fits {
					break pack
				}
			}
		}
		if fits {
			return box, nil
		}
	}
	return tapin.Box{}, errNoFit
}

var errNoFit = &tapinQuoteError{Message: "وزن، ابعاد یا تعداد کالاها با بسته‌های قابل ارسال سازگار نیست. برای هماهنگی ارسال با فروشگاه تماس بگیرید."}

func postBoxes(boxes []tapin.PostPackingBox) []tapin.Box {
	out := make([]tapin.Box, 0, len(boxes))
	for _, b := range boxes {
		out = append(out, tapin.Box{ID: strconv.Itoa(b.ID), Sort: b.ID, LengthCm: b.LengthCm, WidthCm: b.WidthCm, HeightCm: b.HeightCm, IsActive: true})
	}
	return out
}
