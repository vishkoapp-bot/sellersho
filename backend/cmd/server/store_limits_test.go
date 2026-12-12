package main

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestRegisterStoreRejectsInvalidSlugBeforeDatabaseAccess(t *testing.T) {
	repo := repository.NewStoreRepository(nil)
	for _, slug := range []string{" Central ", "mine", "REGISTER", "a", "my/shop", "نامک", "two--words", strings.Repeat("a", 31)} {
		t.Run(slug, func(t *testing.T) {
			payload, err := json.Marshal(map[string]string{"storeName": "Shop", "slug": slug})
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", bytes.NewReader(payload))
			ctx := context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: "seller", Role: "seller"})
			recorder := httptest.NewRecorder()
			handleRegisterStore(recorder, req, ctx, repo)
			if recorder.Code != http.StatusBadRequest || !json.Valid(recorder.Body.Bytes()) {
				t.Fatalf("expected a JSON 400 response, got %d: %s", recorder.Code, recorder.Body)
			}
		})
	}
}

func TestStoreLimitsAndOwnership(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	ctx := context.Background()
	repo := repository.NewStoreRepository(db)
	for _, plan := range []string{"trial", "vip"} {
		t.Run(plan, func(t *testing.T) {
			owner := uuid.New().String()
			mobile := "09" + uuid.New().String()[:13]
			if _, err := db.ExecContext(ctx, `INSERT INTO users (id, mobile, full_name, role, is_active) VALUES ($1, $2, 'Store Limit Test', 'seller', true)`, owner, mobile); err != nil {
				t.Fatal(err)
			}
			defer func() {
				if _, err := db.ExecContext(ctx, `DELETE FROM stores WHERE owner_user_id = $1`, owner); err != nil {
					t.Error(err)
				}
				if _, err := db.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, owner); err != nil {
					t.Error(err)
				}
			}()
			first := domain.Store{ID: uuid.New().String(), Name: "First", Slug: "s-" + uuid.New().String()[:20], OwnerType: "dropshipper", OwnerUserID: &owner, ActivePlanID: plan, ReferralCode: uuid.New().String()[:8]}
			if err := repo.CreateStore(ctx, first); err != nil {
				t.Fatal(err)
			}
			claims := &auth.UserClaims{UserID: owner, Role: "seller", FullName: "Store Limit Test"}
			requestCtx := context.WithValue(ctx, userClaimsKey, claims)
			checkConflict := func(response *httptest.ResponseRecorder, code string) {
				t.Helper()
				var responseBody struct{ Code string }
				if response.Code != http.StatusConflict || json.Unmarshal(response.Body.Bytes(), &responseBody) != nil || responseBody.Code != code {
					t.Fatalf("want conflict %q, got %d: %s", code, response.Code, response.Body)
				}
			}
			payload, err := json.Marshal(map[string]string{"storeName": "Duplicate", "slug": first.Slug})
			if err != nil {
				t.Fatal(err)
			}
			duplicate := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", bytes.NewReader(payload)).WithContext(requestCtx)
			handleRegisterStore(duplicate, req, requestCtx, repo)
			checkConflict(duplicate, "store_slug_taken")
			limit := 1
			if plan == "vip" {
				limit = 10
			}
			for count := 2; count <= limit+1; count++ {
				payload, err := json.Marshal(map[string]string{"storeName": "Additional", "slug": "s-" + uuid.New().String()[:20]})
				if err != nil {
					t.Fatal(err)
				}
				req := httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", bytes.NewReader(payload)).WithContext(requestCtx)
				response := httptest.NewRecorder()
				handleRegisterStore(response, req, requestCtx, repo)
				want := http.StatusCreated
				if count > limit {
					want = http.StatusConflict
				}
				if response.Code != want {
					t.Fatalf("store %d: want %d, got %d: %s", count, want, response.Code, response.Body.String())
				}
				if want == http.StatusConflict {
					checkConflict(response, "store_plan_limit")
				}
			}
			response := httptest.NewRecorder()
			req = httptest.NewRequest(http.MethodGet, "/api/v1/stores/mine", nil).WithContext(requestCtx)
			handleOwnedStoresList(response, req, requestCtx, repo)
			if response.Code != http.StatusOK {
				t.Fatalf("owned stores: %d: %s", response.Code, response.Body.String())
			}
			var responseStores []domain.Store
			if err := json.Unmarshal(response.Body.Bytes(), &responseStores); err != nil {
				t.Fatal(err)
			}
			if len(responseStores) != limit {
				t.Fatalf("want %d owned stores, got %d", limit, len(responseStores))
			}
			stores, err := repo.GetStoresByOwner(ctx, owner)
			if err != nil {
				t.Fatal(err)
			}
			if len(stores) != len(responseStores) {
				t.Fatalf("owned store response count differs from repository: %d vs %d", len(responseStores), len(stores))
			}
			for _, store := range stores {
				if store.OwnerUserID == nil || *store.OwnerUserID != owner {
					t.Fatalf("another owner's store returned: %s", store.ID)
				}
				if store.ActivePlanID != plan {
					t.Fatalf("want inherited plan %s, got %s", plan, store.ActivePlanID)
				}
			}
		})
	}
}

func TestStoreRegistrationRecordsTheCurrentAcceptedContract(t *testing.T) {
	db := setupTestPostgresDB(t)
	defer db.Close()
	repo := repository.NewStoreRepository(db)
	owner := uuid.NewString()
	slug := "contract-" + owner[:8]
	if _, err := db.Exec(`INSERT INTO users (id, mobile, full_name, role)
		VALUES ($1, $2, 'Contract fixture', 'customer')`, owner, "09"+owner[:13]); err != nil {
		t.Fatal(err)
	}
	var current int
	var currentText string
	if err := db.QueryRow(`SELECT seller_contract_version, seller_contract_text FROM platform_settings WHERE id = 1`).Scan(&current, &currentText); err != nil {
		t.Fatal(err)
	}
	const newText = "Contract reviewed by the storefront owner"
	var newVersion int
	if err := db.QueryRow(`UPDATE platform_settings
		SET seller_contract_version = GREATEST(seller_contract_version, 2) + 1, seller_contract_text = $1
		WHERE id = 1 RETURNING seller_contract_version`, newText).Scan(&newVersion); err != nil {
		t.Fatal(err)
	}
	defer func() {
		if _, err := db.Exec(`UPDATE platform_settings SET seller_contract_version = $1, seller_contract_text = $2 WHERE id = 1`, current, currentText); err != nil {
			t.Error(err)
		}
		for _, action := range []struct {
			query string
			value any
		}{
			{`DELETE FROM stores WHERE slug = $1`, slug},
			{`DELETE FROM users WHERE id = $1`, owner},
		} {
			if _, err := db.Exec(action.query, action.value); err != nil {
				t.Error(err)
			}
		}
	}()
	contracts := httptest.NewRecorder()
	handleT01PlatformContracts(contracts, httptest.NewRequest(http.MethodGet, "/api/v1/platform/contracts", nil), db)
	var shown struct {
		SellerContractVersion int
		SellerContractText    string
	}
	if contracts.Code != http.StatusOK || json.Unmarshal(contracts.Body.Bytes(), &shown) != nil ||
		shown.SellerContractVersion != newVersion || shown.SellerContractText != newText {
		t.Fatalf("displayed contract returned %d: %s", contracts.Code, contracts.Body)
	}
	send := func(version int) *httptest.ResponseRecorder {
		t.Helper()
		body, err := json.Marshal(map[string]any{"slug": slug, "storeName": "Fixture", "acceptedContractVersion": version})
		if err != nil {
			t.Fatal(err)
		}
		req := httptest.NewRequest(http.MethodPost, "/api/v1/stores/register", bytes.NewReader(body))
		ctx := context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: owner, Role: "customer"})
		rec := httptest.NewRecorder()
		handleRegisterStore(rec, req.WithContext(ctx), ctx, repo)
		return rec
	}
	stale := send(newVersion - 1)
	var conflict struct{ Code string }
	if stale.Code != http.StatusConflict || json.Unmarshal(stale.Body.Bytes(), &conflict) != nil || conflict.Code != "contract_version_changed" {
		t.Fatalf("outdated acceptance returned %d: %s", stale.Code, stale.Body)
	}
	fresh := send(shown.SellerContractVersion)
	var store domain.Store
	if fresh.Code != http.StatusCreated || json.Unmarshal(fresh.Body.Bytes(), &store) != nil || store.SignedContractVersion != newVersion {
		t.Fatalf("current acceptance returned %d: %s", fresh.Code, fresh.Body)
	}
	t.Run("renewal rejects obsolete and unpublished versions", func(t *testing.T) {
		revisedVersion := newVersion + 1
		if _, err := db.Exec(`UPDATE platform_settings SET seller_contract_version = $1 WHERE id = 1`, revisedVersion); err != nil {
			t.Fatal(err)
		}
		renew := func(version int) *httptest.ResponseRecorder {
			t.Helper()
			body, err := json.Marshal(map[string]any{"signedContractVersion": version, "tagline": "renewed"})
			if err != nil {
				t.Fatal(err)
			}
			req := httptest.NewRequest(http.MethodPut, "/api/v1/stores/"+slug+"/settings", bytes.NewReader(body))
			ctx := context.WithValue(req.Context(), userClaimsKey, &auth.UserClaims{UserID: owner, Role: "seller"})
			rec := httptest.NewRecorder()
			handleSellerStore(rec, req.WithContext(ctx), repo, nil, slug, "settings", "")
			return rec
		}
		for _, version := range []int{newVersion, revisedVersion + 1} {
			rec := renew(version)
			if rec.Code != http.StatusConflict || json.Unmarshal(rec.Body.Bytes(), &conflict) != nil || conflict.Code != "contract_version_changed" {
				t.Fatalf("renewal with version %d returned %d: %s", version, rec.Code, rec.Body)
			}
		}
		readStore := func() domain.Store {
			t.Helper()
			stored, err := repo.GetStoreBySlug(context.Background(), slug)
			if err != nil {
				t.Fatal(err)
			}
			return *stored
		}
		if stored := readStore(); stored.SignedContractVersion != newVersion || stored.Tagline == "renewed" {
			t.Fatal("an invalid renewal changed the signed version or other settings")
		}
		if rec := renew(revisedVersion); rec.Code != http.StatusOK {
			t.Fatalf("renewal of current version returned %d: %s", rec.Code, rec.Body)
		}
		if stored := readStore(); stored.SignedContractVersion != revisedVersion || stored.Tagline != "renewed" {
			t.Fatal("renewal and settings were not saved together")
		}
	})
}
