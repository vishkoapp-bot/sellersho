// catalog-import-digikala imports a reviewed JSONL capture of public product
// responses. It is resumable: source identity is unique and re-runs update
// provenance only, never overwrite a human-curated product.
//
// Input line format:
// {"category_slug":"mobile-phone","response": {<public product response>}}
//
// The command intentionally has no scraping loop. A source endpoint currently
// returning 403/404 must be resolved through an authorized source feed, rather
// than bypassed with cookies or evasive traffic.
package main

import (
	"bufio"
	"context"
	"database/sql"
	"encoding/json"
	"flag"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/drup/platform/internal/catalogimport"
	_ "github.com/lib/pq"
)

type line struct {
	CategorySlug string          `json:"category_slug"`
	Response     json.RawMessage `json:"response"`
}

func main() {
	input := flag.String("input", "", "Reviewed JSONL source capture (required)")
	apply := flag.Bool("apply", false, "Write inactive catalogue drafts; omit for validation only")
	dbURL := flag.String("db", os.Getenv("DATABASE_URL"), "PostgreSQL DSN (prefer DATABASE_URL)")
	flag.Parse()
	if *input == "" {
		log.Fatal("-input is required")
	}
	f, err := os.Open(*input)
	if err != nil {
		log.Fatalf("open input: %v", err)
	}
	defer f.Close()
	var store catalogimport.Store
	if *apply {
		if *dbURL == "" {
			log.Fatal("DATABASE_URL is required with -apply")
		}
		db, err := sql.Open("postgres", *dbURL)
		if err != nil {
			log.Fatal(err)
		}
		defer db.Close()
		db.SetMaxOpenConns(1)
		db.SetMaxIdleConns(1)
		store = catalogimport.Store{DB: db}
	}
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 64*1024), 8*1024*1024)
	var lineNo, valid, created, skipped int
	for scanner.Scan() {
		lineNo++
		var item line
		if err := json.Unmarshal(scanner.Bytes(), &item); err != nil {
			log.Fatalf("line %d: invalid JSON: %v", lineNo, err)
		}
		p, err := catalogimport.ParseDigikalaProduct(item.Response)
		if err != nil {
			log.Fatalf("line %d: invalid public product: %v", lineNo, err)
		}
		if _, err := catalogimport.PriceToman(p.Price, p.PriceCurrency); err != nil && p.Price != nil {
			log.Fatalf("line %d product %s: %v", lineNo, p.SourceProductID, err)
		}
		valid++
		if !*apply {
			continue
		}
		result, err := store.ImportDraft(ctx, item.CategorySlug, p)
		if err != nil {
			log.Fatalf("line %d product %s: %v", lineNo, p.SourceProductID, err)
		}
		if result.Created {
			created++
		}
		if result.Skipped {
			skipped++
		}
	}
	if err := scanner.Err(); err != nil {
		log.Fatalf("read input: %v", err)
	}
	mode := "validated"
	if *apply {
		mode = "applied"
	}
	fmt.Printf("catalog import %s: valid=%d created=%d existing=%d\n", mode, valid, created, skipped)
}
