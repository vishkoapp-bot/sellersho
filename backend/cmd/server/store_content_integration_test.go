package main

import (
	"bytes"
	"context"
	"encoding/json"
	"image"
	"image/png"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/testdb"
	"github.com/gen2brain/webp"
)

func TestStoreContentEndToEnd(t *testing.T) {
	db, err := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if err != nil {
		t.Fatal(err)
	}
	db.SetMaxOpenConns(1)
	if _, err := db.Exec(`CREATE TEMP TABLE stores(id text PRIMARY KEY, slug text, owner_user_id text, template_id text, template_config jsonb);
		CREATE TEMP TABLE store_templates(id text PRIMARY KEY,is_active boolean);
		CREATE TEMP TABLE store_products(store_id text, product_id text);
		CREATE TEMP TABLE products(id text PRIMARY KEY,category_slug text,is_active boolean,supplier_id text);
		CREATE TEMP TABLE suppliers(id text PRIMARY KEY,approval_status text);
		CREATE TEMP TABLE site_content(key text PRIMARY KEY,value text,value_type text,updated_at timestamptz);
		INSERT INTO stores VALUES ('a','mine','owner','tpl-modern-1','{"custom":{"heroTitle":"قدیم","contactPhone":"private"}}'), ('b','other','stranger','tpl-tech-1','{}');
		INSERT INTO store_templates VALUES ('tpl-modern-1', TRUE);
		INSERT INTO suppliers VALUES ('s','approved'),('x','suspended');
		INSERT INTO products VALUES ('pa','books',TRUE,'s'),('pb','computers',TRUE,'s'),('pc','hidden',FALSE,'s'),('pd','blocked',TRUE,'x');
		INSERT INTO store_products VALUES ('a','pa'),('b','pb'),('a','pc'),('a','pd')`); err != nil {
		t.Fatal(err)
	}
	admin := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPatch, "/", strings.NewReader(`{"content":{"storefrontLimits.bannerTitle":"3"}}`))
	handleT01AdminSiteContent(admin, request, db)
	if admin.Code != http.StatusOK {
		t.Fatalf("limit update %d %s", admin.Code, admin.Body)
	}
	api := func(method, slug, body string) *httptest.ResponseRecorder {
		return team05Call(t, func(w http.ResponseWriter, r *http.Request) {
			if method == http.MethodPost {
				handleT01SellerStoreTemplatePublish(w, r, db)
			} else {
				handleT01SellerStoreTemplate(w, r, db)
			}
		}, method, "/?slug="+slug, body, "owner")
	}
	if read := api(http.MethodGet, "mine", ""); read.Code != http.StatusOK || strings.Contains(read.Body.String(), "private") || !strings.Contains(read.Body.String(), "قدیم") {
		t.Fatalf("read returned %d %s", read.Code, read.Body)
	}
	if read := api(http.MethodGet, "other", ""); read.Code != http.StatusNotFound {
		t.Fatalf("cross-store read returned %d", read.Code)
	}
	root := t.TempDir()
	upload := func(slug string) *httptest.ResponseRecorder {
		r := imageRequest(t, "cover.png", testPNG(t, 31, 16))
		r.URL.RawQuery = "slug=" + slug
		r = r.WithContext(context.WithValue(context.Background(), userClaimsKey, &auth.UserClaims{UserID: "owner", Role: "seller"}))
		w := httptest.NewRecorder()
		handleSellerStoreImageUpload(w, r, db, filepath.Join(root, "products"))
		return w
	}
	if w := upload("other"); w.Code != http.StatusNotFound {
		t.Fatalf("cross-store upload %d", w.Code)
	}
	w := upload("mine")
	var result struct {
		ImageURL string `json:"imageUrl"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || w.Code != http.StatusOK || !strings.HasPrefix(result.ImageURL, "/static/uploads/stores/"+storeMediaPrefix("a")) {
		t.Fatalf("upload %d %s", w.Code, w.Body)
	}
	checkStoredWebP(t, filepath.Join(root, "stores", filepath.Base(result.ImageURL)), 31, 16)
	valid := `{"templateId":"tpl-modern-1","templateConfig":{"custom":{"heroTitle":"🎁🎁🎁","heroSlides":[{"image":"` + result.ImageURL + `","link":"product:pa"}],"announcementLink":"category:books","pins":[{"link":"product:pa","x":"41","y":"68"}],"picks":[{"link":"product:pa"}],"heroMobileImage":"/templates/modern/mobile.webp","showCartOffers":false}}}`
	for _, method := range []string{http.MethodPut, http.MethodPost} {
		if w := api(method, "mine", valid); w.Code != http.StatusOK {
			t.Fatalf("valid %s %d %s", method, w.Code, w.Body)
		}
		for _, bad := range []string{
			strings.Replace(valid, "🎁🎁🎁", "🎁🎁🎁🎁", 1),
			strings.Replace(valid, "product:pa", "product:pb", 1),
			strings.Replace(valid, "product:pa", "product:pc", 1),
			strings.Replace(valid, "product:pa", "product:pd", 1),
			strings.Replace(valid, `"x":"41"`, `"x":"150"`, 1),
			strings.Replace(valid, `"link":"product:pa","x"`, `"link":"product:pb","x"`, 1),
			strings.Replace(valid, "category:books", "category:computers", 1),
			strings.Replace(valid, "product:pa", "https://example.test", 1),
			strings.Replace(valid, storeMediaPrefix("a"), storeMediaPrefix("b"), 1),
		} {
			if w := api(method, "mine", bad); w.Code != http.StatusBadRequest {
				t.Fatalf("invalid %s %d %s", method, w.Code, w.Body)
			}
		}
	}
	if saved := api(http.MethodGet, "mine", ""); !strings.Contains(saved.Body.String(), "product:pa") || !strings.Contains(saved.Body.String(), "🎁🎁🎁") || !strings.Contains(saved.Body.String(), "pins") || !strings.Contains(saved.Body.String(), "picks") || !strings.Contains(saved.Body.String(), "mobile.webp") || !strings.Contains(saved.Body.String(), "showCartOffers") {
		t.Fatalf("bad writes changed stored configuration %s", saved.Body)
	}
}

func imageRequest(t *testing.T, name string, data []byte) *http.Request {
	t.Helper()
	var body bytes.Buffer
	writer := multipart.NewWriter(&body)
	file, err := writer.CreateFormFile("image", name)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := file.Write(data); err != nil {
		t.Fatal(err)
	}
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest(http.MethodPost, "/", &body)
	r.Header.Set("Content-Type", writer.FormDataContentType())
	return r
}

func testPNG(t *testing.T, width, height int) []byte {
	t.Helper()
	var b bytes.Buffer
	if err := png.Encode(&b, image.NewNRGBA(image.Rect(0, 0, width, height))); err != nil {
		t.Fatal(err)
	}
	return b.Bytes()
}

func checkStoredWebP(t *testing.T, path string, width, height int) []byte {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	image, err := webp.Decode(bytes.NewReader(raw))
	if err != nil || image.Bounds().Dx() != width || image.Bounds().Dy() != height {
		t.Fatalf("stored image at %s invalid: %v", path, err)
	}
	return raw
}

func TestStoreContentImageUpload(t *testing.T) {
	root := t.TempDir()
	convert := func(name string, data []byte) []byte {
		w := httptest.NewRecorder()
		handlePublicImageUpload(w, imageRequest(t, name, data), root, "banners")
		var result struct{ Filename string }
		if err := json.Unmarshal(w.Body.Bytes(), &result); w.Code != http.StatusOK || err != nil || !strings.HasSuffix(result.Filename, ".webp") {
			t.Fatalf("upload %s returned %d %s", name, w.Code, w.Body)
		}
		raw := checkStoredWebP(t, filepath.Join(root, result.Filename), maxUploadEdge, 10)
		if bytes.Contains(raw, []byte("discard-me")) {
			t.Fatal("original metadata survived transcoding")
		}
		return raw
	}
	encoded := convert("cover.PNG", append(testPNG(t, 2*maxUploadEdge, 20), []byte("discard-me")...))
	convert("again.webp", append(encoded, []byte("discard-me")...))
	// The transparent PNG creates an extended still WebP. Animation must be
	// rejected up front, even when its declared canvas fits our pixel limit.
	if string(encoded[12:16]) != "VP8X" {
		t.Fatal("expected an extended WebP with alpha")
	}
	animated := bytes.Clone(encoded)
	animated[20] |= 0x02
	if _, err := inspectStaticWebP(bytes.NewReader(animated)); err == nil {
		t.Fatal("animation admitted to still decoder")
	}
	var lossless bytes.Buffer
	if err := webp.Encode(&lossless, image.NewNRGBA(image.Rect(0, 0, maxUploadEdge, 10)), webp.Options{Lossless: true}); err != nil {
		t.Fatal(err)
	}
	convert("lossless.webp", lossless.Bytes())
	for _, tc := range []struct {
		name string
		data []byte
	}{
		{"wrong.jpg", testPNG(t, 2, 2)}, {"truncated.jpg", []byte{0xff, 0xd8, 0xff, 0xe0, 0x01}},
		{"vector.svg", []byte("<svg/>")}, {"bad.webp", []byte("RIFF1234WEBPVP8 ")},
		{"animated.webp", animated}, {"truncated.webp", encoded[:len(encoded)/2]}, {"empty.webp", nil},
		{"huge.png", testPNG(t, 16384, 1)}, {"oversize.png", make([]byte, maxUploadBytes+1)},
	} {
		w := httptest.NewRecorder()
		handlePublicImageUpload(w, imageRequest(t, tc.name, tc.data), root, "banners")
		if w.Code != http.StatusBadRequest {
			t.Errorf("accepted %s: %d", tc.name, w.Code)
		}
	}
	if files, err := os.ReadDir(root); err != nil || len(files) != 3 {
		t.Fatalf("rejected uploads wrote files: %v %v", files, err)
	}
}
