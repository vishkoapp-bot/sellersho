// catalog-import-digikala imports a reviewed JSONL capture of public product
// responses or human-reviewed public-page captures. It is resumable: source
// identity is unique and re-runs update provenance only, never overwrite a
// human-curated product.
//
// API response line format:
// {"category_slug":"mobile-phone","response": {<public product response>}}
//
// Manual line format (-format=manual):
// {"category_slug":"mobile-phone","response":{"source_product_id":"123",...}}
//
// The command intentionally has no scraping loop. A source endpoint currently
// returning 403/404 must be resolved through an authorized source feed, rather
// than bypassed with cookies or evasive traffic. The manual format is for a
// reviewer who reads a public product page in a normal browser.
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

const defaultPublishCentral = true

func importOptions(publishCentral, draft bool) catalogimport.ImportOptions {
	if draft {
		return catalogimport.ImportOptions{}
	}
	return catalogimport.ImportOptions{PublishFromCentralCatalog: publishCentral}
}

func main() {
	input := flag.String("input", "", "Reviewed JSONL source capture (required)")
	format := flag.String("format", "api", "Capture format: api or manual")
	apply := flag.Bool("apply", false, "Write reviewed catalogue records; omit for validation only")
	// Imports are central-catalogue records by default. External catalogue data
	// must never silently become another supplier's stock or offer. A reviewer
	// can still import an inactive draft explicitly when publication is not yet
	// intended.
	publishCentral := flag.Bool("publish-central", defaultPublishCentral, "Publish reviewed records as zero-stock products owned by the central catalogue")
	draft := flag.Bool("draft", false, "Import reviewed records as inactive central-catalogue drafts")
	dbURL := flag.String("db", os.Getenv("DATABASE_URL"), "PostgreSQL DSN (prefer DATABASE_URL)")
	flag.Parse()
	if *input == "" {
		log.Fatal("-input is required")
	}
	options := importOptions(*publishCentral, *draft)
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
	var lineNo, valid, created, promoted, skipped int
	for scanner.Scan() {
		lineNo++
		var item line
		if err := json.Unmarshal(scanner.Bytes(), &item); err != nil {
			log.Fatalf("line %d: invalid JSON: %v", lineNo, err)
		}
		var p catalogimport.Product
		var err error
		switch *format {
		case "api":
			p, err = catalogimport.ParseDigikalaProduct(item.Response)
		case "manual":
			p, err = catalogimport.ParseManualDigikalaProduct(item.Response)
		default:
			log.Fatalf("unsupported -format %q (use api or manual)", *format)
		}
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
		var result catalogimport.Result
		if options.PublishFromCentralCatalog {
			result, err = store.Import(ctx, item.CategorySlug, p, options)
		} else {
			result, err = store.ImportDraft(ctx, item.CategorySlug, p)
		}
		if err != nil {
			log.Fatalf("line %d product %s: %v", lineNo, p.SourceProductID, err)
		}
		if result.Created {
			created++
		}
		if result.Promoted {
			promoted++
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
	if options.PublishFromCentralCatalog {
		mode = "published centrally"
	}
	fmt.Printf("catalog import %s: valid=%d created=%d promoted=%d existing=%d\n", mode, valid, created, promoted, skipped)
}
