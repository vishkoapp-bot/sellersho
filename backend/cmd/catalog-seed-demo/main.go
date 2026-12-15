// catalog-seed-demo creates a clearly labelled, non-sellable demo catalogue.
// It is intentionally separate from supplier and external-source imports:
// records belong to the central catalogue, hold no inventory, and tell the
// shopper that their fields exist solely for interface testing.
//
// By default it only reports how many records would be created. `-apply`
// creates two variable products for every active leaf category and is
// idempotent, so a later run fills only records that do not already exist.
package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"sort"
	"strings"
	"time"

	_ "github.com/lib/pq"
)

type category struct {
	ID, Title, Slug, ParentID, ImageURL string
}

type demoProduct struct {
	ID, Slug, Title, Description, ImageURL string
	Category                               category
	Price                                  int64
}

func main() {
	apply := flag.Bool("apply", false, "Write demo products; omit for a dry-run")
	perCategory := flag.Int("per-category", 2, "Demo products per active leaf category")
	dbURL := flag.String("db", os.Getenv("DATABASE_URL"), "PostgreSQL DSN (prefer DATABASE_URL)")
	flag.Parse()
	if *perCategory < 1 || *perCategory > 10 {
		log.Fatal("per-category must be between 1 and 10")
	}
	if strings.TrimSpace(*dbURL) == "" {
		log.Fatal("DATABASE_URL is required")
	}
	db, err := sql.Open("postgres", *dbURL)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	db.SetMaxOpenConns(2)
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Minute)
	defer cancel()
	if err := db.PingContext(ctx); err != nil {
		log.Fatal(err)
	}
	categories, err := activeLeafCategories(ctx, db)
	if err != nil {
		log.Fatal(err)
	}
	products := make([]demoProduct, 0, len(categories)*(*perCategory))
	for _, c := range categories {
		for position := 1; position <= *perCategory; position++ {
			products = append(products, newDemoProduct(c, position))
		}
	}
	if !*apply {
		fmt.Printf("demo catalogue dry-run: leaf_categories=%d products=%d variants=%d\n", len(categories), len(products), len(products)*2)
		return
	}
	created, existing, err := applyProducts(ctx, db, products)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("demo catalogue applied: created=%d existing=%d products=%d variants=%d\n", created, existing, len(products), len(products)*2)
}

func activeLeafCategories(ctx context.Context, db *sql.DB) ([]category, error) {
	rows, err := db.QueryContext(ctx, `SELECT id,title,slug,COALESCE(parent_id,''),COALESCE(image_url,'') FROM categories WHERE is_active=TRUE ORDER BY depth,sort_order,title`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	byID := map[string]category{}
	children := map[string]bool{}
	for rows.Next() {
		var c category
		if err := rows.Scan(&c.ID, &c.Title, &c.Slug, &c.ParentID, &c.ImageURL); err != nil {
			return nil, err
		}
		byID[c.ID] = c
		if c.ParentID != "" {
			children[c.ParentID] = true
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	leaves := make([]category, 0)
	for _, c := range byID {
		if children[c.ID] {
			continue
		}
		c.ImageURL = inheritedImage(c, byID)
		leaves = append(leaves, c)
	}
	sort.Slice(leaves, func(i, j int) bool { return leaves[i].Slug < leaves[j].Slug })
	return leaves, nil
}

func inheritedImage(c category, byID map[string]category) string {
	seen := map[string]bool{}
	for c.ID != "" && !seen[c.ID] {
		seen[c.ID] = true
		if strings.TrimSpace(c.ImageURL) != "" {
			return c.ImageURL
		}
		c = byID[c.ParentID]
	}
	return ""
}

func newDemoProduct(c category, position int) demoProduct {
	key := c.Slug + fmt.Sprintf("-%d", position)
	hash := digest(key)
	model := []string{"استاندارد", "پلاس", "روزمره", "پیشرفته"}[int(hash[0])%4]
	price := int64(490000 + int(hash[1])%90*100000 + position*50000)
	return demoProduct{
		ID:          "demo-" + hash[:16],
		Slug:        "demo-" + c.Slug + fmt.Sprintf("-%d", position),
		Title:       fmt.Sprintf("نمونهٔ نمایشی %s مدل %s", c.Title, model),
		Description: fmt.Sprintf("این کالا یک نمونهٔ نمایشی برای ارزیابی تجربهٔ کاربری دستهٔ «%s» است. اطلاعات آن برای آزمون جست‌وجو، نمایش مشخصات و انتخاب تنوع‌ها طراحی شده و موجودی فروش واقعی ندارد.", c.Title),
		ImageURL:    c.ImageURL,
		Category:    c,
		Price:       price,
	}
}

func applyProducts(ctx context.Context, db *sql.DB, products []demoProduct) (created, existing int, err error) {
	for start := 0; start < len(products); start += 100 {
		end := start + 100
		if end > len(products) {
			end = len(products)
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			return created, existing, err
		}
		for _, product := range products[start:end] {
			wasCreated, err := insertProduct(ctx, tx, product)
			if err != nil {
				_ = tx.Rollback()
				return created, existing, err
			}
			if wasCreated {
				created++
			} else {
				existing++
			}
		}
		if err := tx.Commit(); err != nil {
			return created, existing, err
		}
	}
	return created, existing, nil
}

func insertProduct(ctx context.Context, tx *sql.Tx, product demoProduct) (bool, error) {
	schema, _ := json.Marshal(map[string]any{
		"version": 2, "type": "variable", "attributes": []any{map[string]any{
			"id": "color", "name": "رنگ", "role": "axis", "source": "local",
			"values": []any{map[string]any{"id": "demo:olive", "label": "سبز زیتونی", "hexCode": "#697C68"}, map[string]any{"id": "demo:stone", "label": "طوسی روشن", "hexCode": "#CBD0CE"}},
		}},
	})
	specs, _ := json.Marshal(map[string]string{
		"کاربری": "نمایش و آزمون کاتالوگ", "دسته‌بندی": product.Category.Title,
		"وضعیت فروش": "نمونهٔ آزمایشی؛ موجودی صفر", "منشأ تصویر": "تصویر دسته‌بندی سلرشو",
	})
	result, err := tx.ExecContext(ctx, `INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,specs,description,brand,is_active,product_type,schema_version,attribute_schema,fulfillment_method,warehouse_name,preparation_days)
		VALUES ($1,$2,$3,$4,NULL,$5,$5,0,TRUE,0,$6,$7::jsonb,$8,'کاتالوگ نمایشی سلرشو',TRUE,'variable',2,$9::jsonb,'warehouse','انبار مرکزی',1)
		ON CONFLICT (id) DO NOTHING`, product.ID, product.Title, product.Slug, product.Category.Slug, product.Price, product.ImageURL, string(specs), product.Description, string(schema))
	if err != nil {
		return false, err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if changed == 0 {
		return false, nil
	}
	for index, v := range []struct{ id, title, hex string }{{"demo:olive", "سبز زیتونی", "#697C68"}, {"demo:stone", "طوسی روشن", "#CBD0CE"}} {
		attrs, _ := json.Marshal(map[string]string{"رنگ": v.title})
		selection, _ := json.Marshal(map[string]string{"color": v.id})
		combination, _ := json.Marshal([][2]string{{"color", v.id}})
		spnc := strings.ToUpper(digest(product.ID + ":" + v.id)[:8])
		_, err := tx.ExecContext(ctx, `INSERT INTO product_variants(product_id,spnc,variant_name,attributes,is_default,stock,supplier_base_cost,selection,combination_key,inventory_mode,is_active)
			VALUES($1,$2,$3,$4::jsonb,$5,0,$6,$7::jsonb,$8,'tracked',TRUE)`, product.ID, spnc, v.title, string(attrs), index == 0, product.Price, string(selection), string(combination))
		if err != nil {
			return false, err
		}
	}
	return true, nil
}

func digest(value string) string {
	sum := sha256.Sum256([]byte(value))
	return hex.EncodeToString(sum[:])
}
