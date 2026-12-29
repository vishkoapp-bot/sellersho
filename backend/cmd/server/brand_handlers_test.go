package main

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestCatalogBrandPolicy(t *testing.T) {
	for _, c := range []struct {
		origin, relation, site, share, proof, reference string
		valid                                           bool
	}{
		{"iran", "owner", "", "false", "", "", false}, {"iran", "agent", "", "true", "", "", false},
		{"iran", "owner", "", "", "%PDF-1.6", "", false}, {"iran", "agent", "", "true", "text", "", false},
		{"iran", "owner", "", "false", "%PDF-1.6", "", true}, {"iran", "agent", "", "true", "%PDF-1.6", "", true},
		{"iran", "public", "", "", "", "", false}, {"iran", "public", "", "", "", "مرجع", true},
		{"foreign", "public", "", "", "", "info", false}, {"foreign", "public", "javascript:bad", "", "", "reference", false},
		{"foreign", "public", "https://example.test", "", "", "reference", true},
		{"foreign", "agent", "https://example.test", "true", "", "reference", false},
	} {
		var body bytes.Buffer
		w := multipart.NewWriter(&body)
		for k, v := range map[string]string{"name": "نمونه", "origin": c.origin, "relation": c.relation, "website": c.site, "shared": c.share, "description": c.reference} {
			w.WriteField(k, v)
		}
		if c.proof != "" {
			file, _ := w.CreateFormFile("document", "proof.pdf")
			file.Write([]byte(c.proof))
		}
		w.Close()
		req := httptest.NewRequest("POST", "/", &body)
		req.Header.Set("Content-Type", w.FormDataContentType())
		if err := req.ParseMultipartForm(1 << 20); err != nil {
			t.Fatal(err)
		}
		_, err := parseBrand(req)
		if (err == nil) != c.valid {
			t.Fatalf("%+v: %v", c, err)
		}
	}
	forbidden := httptest.NewRecorder()
	serveBrandDocument(forbidden, httptest.NewRequest("GET", "/", nil), nil, "other")
	if forbidden.Code != http.StatusForbidden {
		t.Fatal("unprivileged download")
	}
}
func TestCatalogBrandVisibility(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	ctx := context.Background()
	repo := repository.NewSupplierRepository(db)
	admin := repository.NewAdminRepository(db)
	supplier := func() string {
		s := "sup-" + uuid.NewString()
		var user string
		if err := db.QueryRow("INSERT INTO users(mobile,full_name,role,is_active) VALUES($1,'Owner','customer',true) RETURNING id", fmt.Sprintf("0900%07d", uuid.New().ID()%1e7)).Scan(&user); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec("INSERT INTO suppliers(id,name,owner_user_id) VALUES($1,'Test',$2)", s, user); err != nil {
			t.Fatal(err)
		}
		return s
	}
	a, b := supplier(), supplier()
	for _, shared := range []bool{false, true} {
		request := repository.BrandRequest{Name: "کیان " + uuid.NewString(), Relation: "owner", Origin: "iran", Shared: shared, DocumentType: "application/pdf", Document: []byte("%PDF-1.7")}
		id, err := repo.RequestBrand(ctx, a, request)
		if err != nil {
			t.Fatal(err)
		}
		check := func(s string, want bool) {
			list, err := repo.BrandOptions(ctx, s)
			if err != nil {
				t.Fatal(err)
			}
			got := false
			for _, option := range list {
				if option.TitleFa == request.Name {
					got = true
				}
			}
			if got != want {
				t.Fatalf("shared=%t, want=%t", shared, want)
			}
		}
		check(a, false)
		check(b, false)
		mime, doc, err := admin.BrandDocument(ctx, id)
		if err != nil || mime != request.DocumentType || !bytes.Equal(doc, request.Document) {
			t.Fatal("private attachment mismatch", err)
		}
		if err = admin.ReviewPendingApproval(ctx, id, "approved", ""); err != nil {
			t.Fatal(err)
		}
		check(a, true)
		check(b, shared)
		request.Name = strings.ReplaceAll(request.Name, "کیان ", "كيان")
		if _, err = repo.RequestBrand(ctx, b, request); !errors.Is(err, repository.ErrBrandTaken) {
			t.Fatal("reserved brand", err)
		}
		if err = admin.ReviewPendingApproval(ctx, id, "rejected", "late"); !errors.Is(err, repository.ErrApprovalNotPending) {
			t.Fatal("duplicate decision", err)
		}
	}
	public := repository.BrandRequest{Name: uuid.NewString(), Origin: "foreign", Relation: "public", Shared: true, Website: "https://example.test", Description: "sample"}
	id, err := repo.RequestBrand(ctx, b, public)
	if err != nil {
		t.Fatal(err)
	}
	if err = admin.ReviewPendingApproval(ctx, id, "rejected", "missing details"); err != nil {
		t.Fatal(err)
	}
	if _, err = repo.RequestBrand(ctx, a, public); err != nil {
		t.Fatal("rejected reservation was not released", err)
	}
}
