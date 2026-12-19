// catalog-export-digikala captures explicitly reviewed public product IDs in
// the JSONL format consumed by catalog-import-digikala. It is deliberately a
// narrow, polite exporter: callers choose the products, requests are rate
// limited, and a non-success response stops the run rather than triggering
// retries, cookie use, or traffic-evasion behaviour.
//
// Input JSONL format:
//
//	{"category_slug":"mobile","product_id":"12345"}
//	{"category_slug":"mobile","source_url":"https://www.digikala.com/product/dkp-12345/..."}
//
// The output carries the source response verbatim so the importer can retain
// provenance and independently validate its structure.
package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/drup/platform/internal/catalogimport"
)

const defaultEndpoint = "https://api.digikala.com/v2/product/%s/"

var (
	productIDPattern        = regexp.MustCompile(`(?:^|/)dkp-([0-9]+)(?:[-/]|$)`)
	numericProductIDPattern = regexp.MustCompile(`^[0-9]+$`)
)

type inputRecord struct {
	CategorySlug string `json:"category_slug"`
	ProductID    string `json:"product_id"`
	SourceURL    string `json:"source_url"`
}

type outputRecord struct {
	CategorySlug string          `json:"category_slug"`
	Response     json.RawMessage `json:"response"`
}

type exporter struct {
	client    *http.Client
	endpoint  string
	userAgent string
	delay     time.Duration
}

func main() {
	input := flag.String("input", "", "Reviewed JSONL manifest of Digikala product IDs (required)")
	output := flag.String("output", "", "Destination JSONL capture (required)")
	endpoint := flag.String("endpoint-template", defaultEndpoint, "Public product endpoint template containing one %s")
	delay := flag.Duration("delay", 1200*time.Millisecond, "Minimum pause between public requests")
	timeout := flag.Duration("timeout", 20*time.Second, "Per-request timeout")
	userAgent := flag.String("user-agent", "SellershoCatalogExporter/1.0 (+https://sellersho.ir/catalog-source)", "Transparent HTTP User-Agent")
	flag.Parse()
	if strings.TrimSpace(*input) == "" || strings.TrimSpace(*output) == "" {
		log.Fatal("-input and -output are required")
	}
	if strings.Count(*endpoint, "%s") != 1 || *delay < 0 || *timeout <= 0 {
		log.Fatalf("endpoint must contain exactly one %%s; delay must be non-negative and timeout positive")
	}

	source, err := os.Open(*input)
	if err != nil {
		log.Fatal(err)
	}
	defer source.Close()
	if err := os.MkdirAll(filepath.Dir(*output), 0o755); err != nil && filepath.Dir(*output) != "." {
		log.Fatal(err)
	}
	temporary := *output + ".partial"
	destination, err := os.Create(temporary)
	if err != nil {
		log.Fatal(err)
	}
	defer func() { _ = destination.Close() }()
	completed := false
	defer func() {
		if !completed {
			_ = os.Remove(temporary)
		}
	}()

	ctx := context.Background()
	x := exporter{client: &http.Client{Timeout: *timeout}, endpoint: *endpoint, userAgent: *userAgent, delay: *delay}
	scanner := bufio.NewScanner(source)
	scanner.Buffer(make([]byte, 64*1024), 1024*1024)
	writer := bufio.NewWriter(destination)
	count := 0
	for scanner.Scan() {
		line := count + 1
		var in inputRecord
		if err := json.Unmarshal(scanner.Bytes(), &in); err != nil {
			log.Fatalf("line %d: invalid JSON: %v", line, err)
		}
		id, err := sourceID(in)
		if err != nil {
			log.Fatalf("line %d: %v", line, err)
		}
		if strings.TrimSpace(in.CategorySlug) == "" {
			log.Fatalf("line %d: category_slug is required", line)
		}
		response, err := x.fetch(ctx, id)
		if err != nil {
			log.Fatalf("line %d product %s: %v", line, id, err)
		}
		product, err := catalogimport.ParseDigikalaProduct(response)
		if err != nil {
			log.Fatalf("line %d product %s: source response rejected: %v", line, id, err)
		}
		if product.SourceProductID != id {
			log.Fatalf("line %d: response product ID %s does not match requested ID %s", line, product.SourceProductID, id)
		}
		encoded, err := json.Marshal(outputRecord{CategorySlug: strings.TrimSpace(in.CategorySlug), Response: response})
		if err != nil {
			log.Fatal(err)
		}
		if _, err := writer.Write(append(encoded, '\n')); err != nil {
			log.Fatal(err)
		}
		count++
		if x.delay > 0 {
			time.Sleep(x.delay)
		}
	}
	if err := scanner.Err(); err != nil {
		log.Fatal(err)
	}
	if err := writer.Flush(); err != nil {
		log.Fatal(err)
	}
	if err := destination.Close(); err != nil {
		log.Fatal(err)
	}
	if err := os.Rename(temporary, *output); err != nil {
		log.Fatal(err)
	}
	completed = true
	fmt.Printf("catalog export complete: products=%d output=%s\n", count, *output)
}

func sourceID(in inputRecord) (string, error) {
	if id := strings.TrimSpace(in.ProductID); numericProductIDPattern.MatchString(id) {
		return id, nil
	}
	u, err := url.Parse(strings.TrimSpace(in.SourceURL))
	if err != nil || u.Scheme != "https" || (u.Hostname() != "digikala.com" && !strings.HasSuffix(u.Hostname(), ".digikala.com")) {
		return "", errors.New("provide a numeric product_id or an absolute Digikala product URL")
	}
	match := productIDPattern.FindStringSubmatch(u.Path)
	if len(match) != 2 {
		return "", errors.New("source_url has no Digikala dkp product ID")
	}
	return match[1], nil
}

func (x exporter) fetch(ctx context.Context, productID string) (json.RawMessage, error) {
	requestURL := fmt.Sprintf(x.endpoint, url.PathEscape(productID))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, requestURL, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", x.userAgent)
	response, err := x.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("fetch public source: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("public source returned HTTP %d; stop and use an authorised feed or a reviewer capture", response.StatusCode)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, 8*1024*1024+1))
	if err != nil {
		return nil, err
	}
	if len(body) > 8*1024*1024 || !json.Valid(body) {
		return nil, errors.New("public source returned an invalid or oversized JSON response")
	}
	return json.RawMessage(body), nil
}
