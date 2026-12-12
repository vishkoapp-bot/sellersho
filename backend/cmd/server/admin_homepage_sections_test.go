package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/drup/platform/internal/testdb"
)

func TestAdminHomepageChangesReachPublicFeed(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TEMP TABLE homepage_sections (
		id text PRIMARY KEY, section_type text NOT NULL, title text,
		config jsonb NOT NULL DEFAULT '{}', sort_order int NOT NULL,
		is_active boolean NOT NULL, updated_at timestamptz NOT NULL DEFAULT now()
	);
	INSERT INTO homepage_sections (id, section_type, title, sort_order, is_active) VALUES
		('promo', 'promo_banner', 'پیشنهاد قبلی', 10, true),
		('stores', 'store_carousel', 'فروشندگان', 20, true);`)
	if err != nil {
		t.Fatal(err)
	}
	const path = "/api/v1/admin/homepage-sections/"
	publicSections := func() []t01HomepageSection {
		t.Helper()
		response := httptest.NewRecorder()
		handleT01HomepageSections(response, httptest.NewRequest(http.MethodGet, "/api/v1/homepage-sections", nil), db)
		if response.Code != http.StatusOK {
			t.Fatalf("public sections: %d %s", response.Code, response.Body)
		}
		var data struct{ Sections []t01HomepageSection }
		if err := json.Unmarshal(response.Body.Bytes(), &data); err != nil {
			t.Fatal(err)
		}
		return data.Sections
	}
	update := func(id, body string) int {
		response := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPut, path+id, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		handleT01AdminHomepageSectionByID(response, req, db, id)
		return response.Code
	}
	reorder := func(body string) int {
		response := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPut, path+"reorder", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		handleT01AdminHomepageSectionsReorder(response, req, db)
		return response.Code
	}

	if code := update("stores", `{"title":"فروشگاه منتخب","config":{"limit":1,"offset":1}}`); code != http.StatusOK {
		t.Fatalf("update stores: %d", code)
	}
	if code := reorder(`{"order":["stores","missing"]}`); code != http.StatusNotFound {
		t.Fatalf("reorder with deleted section: %d", code)
	}
	if sections := publicSections(); len(sections) != 2 || sections[0].ID != "promo" || sections[1].SortOrder != 20 {
		t.Fatalf("failed reorder changed the public feed: %#v", sections)
	}
	if code := reorder(`{"order":["stores","promo"]}`); code != http.StatusOK {
		t.Fatalf("reorder stores: %d", code)
	}
	sections := publicSections()
	if len(sections) != 2 || sections[0].ID != "stores" || sections[0].Title == nil || *sections[0].Title != "فروشگاه منتخب" {
		t.Fatalf("saved title or order missing: %#v", sections)
	}
	var config struct{ Limit, Offset int }
	if err := json.Unmarshal(sections[0].Config, &config); err != nil || config.Limit != 1 || config.Offset != 1 {
		t.Fatalf("saved configuration missing: %s (%v)", sections[0].Config, err)
	}
	if code := update("stores", `{"isActive":false}`); code != http.StatusOK {
		t.Fatalf("hide stores: %d", code)
	}
	if sections := publicSections(); len(sections) != 1 || sections[0].ID != "promo" {
		t.Fatalf("hidden section remains public: %#v", sections)
	}
	create := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(`{"sectionType":"product_grid","title":"کالاهای انتخاب‌شده","config":{"productIds":["product-b","product-a"],"surface":"tinted"},"sortOrder":40,"isActive":true}`))
	req.Header.Set("Content-Type", "application/json")
	handleT01AdminHomepageSections(create, req, db)
	if create.Code != http.StatusCreated {
		t.Fatalf("create curated section: %d %s", create.Code, create.Body)
	}
	sections = publicSections()
	if len(sections) != 2 || sections[1].SectionType != "product_grid" {
		t.Fatalf("curated product selection missing: %#v", sections)
	}
	var curated struct{ ProductIDs []string }
	if err := json.Unmarshal(sections[1].Config, &curated); err != nil || !slices.Equal(curated.ProductIDs, []string{"product-b", "product-a"}) {
		t.Fatalf("curated product order missing: %s (%v)", sections[1].Config, err)
	}
	if code := update(sections[1].ID, `{"config":{"productIds":["dupe","dupe"]}}`); code != http.StatusBadRequest {
		t.Fatalf("duplicate selection returned %d", code)
	}
}

func TestAdminHomepageSectionHistoryIsDurableAndPaginated(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`CREATE TEMP TABLE homepage_sections (
		id text PRIMARY KEY, section_type text NOT NULL, title text,
		config jsonb NOT NULL DEFAULT '{}', sort_order int NOT NULL,
		is_active boolean NOT NULL, starts_at timestamptz, ends_at timestamptz,
		updated_at timestamptz NOT NULL DEFAULT now()
	);
	CREATE TEMP TABLE homepage_section_history (
		id uuid PRIMARY KEY DEFAULT gen_random_uuid(), section_id text NOT NULL,
		action text NOT NULL, section_type text, title text, config jsonb,
		sort_order int, is_active boolean, starts_at timestamptz, ends_at timestamptz,
		changed_by text, changed_at timestamptz NOT NULL DEFAULT now()
	);
	INSERT INTO homepage_sections (id, section_type, title, sort_order, is_active)
	VALUES ('section-a', 'promo_banner', 'اولیه', 10, true);`)
	if err != nil {
		t.Fatal(err)
	}
	put := func(id, body string) int {
		t.Helper()
		req := httptest.NewRequest(http.MethodPut, "/api/v1/admin/homepage-sections/"+id, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		return func() int {
			response := httptest.NewRecorder()
			handleT01AdminHomepageSectionByID(response, req, db, id)
			return response.Code
		}()
	}
	if code := put("section-a", `{"title":"به‌روزشده","config":{"surface":"tinted"}}`); code != http.StatusOK {
		t.Fatalf("update section: %d", code)
	}
	create := httptest.NewRecorder()
	createReq := httptest.NewRequest(http.MethodPost, "/api/v1/admin/homepage-sections", strings.NewReader(`{"sectionType":"product_grid","title":"جدید","config":{"productIds":["p-1"]},"sortOrder":20,"isActive":true}`))
	createReq.Header.Set("Content-Type", "application/json")
	handleT01AdminHomepageSections(create, createReq, db)
	if create.Code != http.StatusCreated {
		t.Fatalf("create section: %d %s", create.Code, create.Body)
	}
	var created struct {
		ID string `json:"id"`
	}
	if err := json.Unmarshal(create.Body.Bytes(), &created); err != nil || created.ID == "" {
		t.Fatalf("created id: %s (%v)", create.Body, err)
	}
	remove := httptest.NewRecorder()
	handleT01AdminHomepageSectionByID(remove, httptest.NewRequest(http.MethodDelete, "/api/v1/admin/homepage-sections/"+created.ID, nil), db, created.ID)
	if remove.Code != http.StatusOK {
		t.Fatalf("delete section: %d %s", remove.Code, remove.Body)
	}
	history := httptest.NewRecorder()
	historyReq := httptest.NewRequest(http.MethodGet, "/api/v1/admin/homepage-sections/history?limit=2", nil)
	handleT01AdminHomepageSectionsHistory(history, historyReq, db)
	if history.Code != http.StatusOK {
		t.Fatalf("history: %d %s", history.Code, history.Body)
	}
	// Decode the envelope with a small raw pass so the test asserts the
	// durable row count/actions without coupling to presentation fields.
	var raw struct {
		History []map[string]interface{} `json:"history"`
		HasMore bool                     `json:"hasMore"`
	}
	if err := json.Unmarshal(history.Body.Bytes(), &raw); err != nil {
		t.Fatal(err)
	}
	if len(raw.History) != 2 || !raw.HasMore {
		t.Fatalf("history pagination = %s", history.Body.String())
	}
}
