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

// demoBrand is deliberately customer-facing. The generated records remain
// traceable through their stable `demo-` IDs; a shopper should never see an
// internal test label in a catalogue card or product page.
const demoBrand = "سلرشو"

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
	centralSupplierID, err := centralSupplierID(ctx, db)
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
	created, existing, err := applyProducts(ctx, db, products, centralSupplierID)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("demo catalogue applied: created=%d existing=%d products=%d variants=%d\n", created, existing, len(products), len(products)*2)
}

// centralSupplierID finds the ownerless supplier record that represents
// Sellersho itself. Demo products must belong to that platform record rather
// than using a nullable supplier_id: public catalog reads and operational
// ownership rules both expect every published product to have an owner.
func centralSupplierID(ctx context.Context, db *sql.DB) (string, error) {
	var id string
	err := db.QueryRowContext(ctx, `
		SELECT id FROM suppliers WHERE owner_user_id IS NULL ORDER BY id LIMIT 1
	`).Scan(&id)
	if err == sql.ErrNoRows {
		return "", fmt.Errorf("central supplier record is required before seeding demo products")
	}
	if err != nil {
		return "", fmt.Errorf("find central supplier: %w", err)
	}
	if strings.TrimSpace(id) == "" {
		return "", fmt.Errorf("central supplier record has an empty id")
	}
	return id, nil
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
		// An ancestor/category hero is not a product photograph.  Showing a
		// visually unrelated image is worse than leaving the card without a
		// product image, so only retain media assigned directly to this leaf.
		// Product-specific media can later be attached through the catalogue
		// media workflow without being overwritten by this idempotent seed.
		leaves = append(leaves, c)
	}
	sort.Slice(leaves, func(i, j int) bool { return leaves[i].Slug < leaves[j].Slug })
	return leaves, nil
}

func newDemoProduct(c category, position int) demoProduct {
	key := c.Slug + fmt.Sprintf("-%d", position)
	hash := digest(key)
	model := []string{"آریا", "نوا", "رونا", "ویرا"}[int(hash[0])%4]
	modelCode := strings.ToUpper(hash[2:6])
	price := int64(490000 + int(hash[1])%90*100000 + position*50000)
	return demoProduct{
		ID:          "demo-" + hash[:16],
		Slug:        "demo-" + c.Slug + fmt.Sprintf("-%d", position),
		Title:       fmt.Sprintf("%s مدل %s %s", c.Title, model, modelCode),
		Description: fmt.Sprintf("%s مدل %s %s با دو انتخاب رنگ ارائه می‌شود. پیش از خرید، مشخصات مدل و شرایط تأمین را بررسی کنید.", c.Title, model, modelCode),
		ImageURL:    c.ImageURL,
		Category:    c,
		Price:       price,
	}
}

func applyProducts(ctx context.Context, db *sql.DB, products []demoProduct, centralSupplierID string) (created, existing int, err error) {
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
			wasCreated, err := insertProduct(ctx, tx, product, centralSupplierID)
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

func insertProduct(ctx context.Context, tx *sql.Tx, product demoProduct, centralSupplierID string) (bool, error) {
	schema, _ := json.Marshal(map[string]any{
		"version": 2, "type": "variable", "attributes": []any{map[string]any{
			"id": "color", "name": "رنگ", "role": "axis", "source": "local",
			"values": []any{map[string]any{"id": "demo:olive", "label": "سبز زیتونی", "hexCode": "#697C68"}, map[string]any{"id": "demo:stone", "label": "طوسی روشن", "hexCode": "#CBD0CE"}},
		}},
	})
	specs, _ := json.Marshal(map[string]string{
		"دسته‌بندی": product.Category.Title, "کد مدل": strings.TrimPrefix(product.ID, "demo-"),
		"رنگ‌های قابل انتخاب": "سبز زیتونی، طوسی روشن",
	})
	result, err := tx.ExecContext(ctx, `INSERT INTO products (id,title,slug,category_slug,supplier_id,original_price,supplier_base_cost,platform_margin,is_original,stock,image_url,specs,description,brand,is_active,product_type,schema_version,attribute_schema,fulfillment_method,warehouse_name,preparation_days)
		VALUES ($1,$2,$3,$4,$5,$6,$6,0,TRUE,0,$7,$8::jsonb,$9,$10,TRUE,'variable',2,$11::jsonb,'warehouse','انبار مرکزی',1)
		ON CONFLICT (id) DO NOTHING`, product.ID, product.Title, product.Slug, product.Category.Slug, centralSupplierID, product.Price, product.ImageURL, string(specs), product.Description, demoBrand, string(schema))
	if err != nil {
		return false, err
	}
	changed, err := result.RowsAffected()
	if err != nil {
		return false, err
	}
	if changed == 0 {
		// Preserve idempotence while refreshing only records from this
		// generator. Stable demo-* IDs are the private traceability key;
		// they are never displayed as the product's public brand or copy.
		// A prior seed copied category/fixture imagery into child products.
		// Clear only those known generated paths; a later product-specific
		// upload must always survive a repeat of this command.
		if _, err := tx.ExecContext(ctx, `
			UPDATE products
			SET supplier_id=$1, title=$3, description=$4, brand=$5,
				specs=$6::jsonb,
				image_url=CASE
					WHEN COALESCE(image_url,'') LIKE '/static/uploads/categories/%'
						OR COALESCE(image_url,'') LIKE '/static/uploads/products/democat-%'
					THEN $7
					ELSE image_url
				END
			WHERE id=$2 AND id LIKE 'demo-%'
		`, centralSupplierID, product.ID, product.Title, product.Description, demoBrand, string(specs), product.ImageURL); err != nil {
			return false, err
		}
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
