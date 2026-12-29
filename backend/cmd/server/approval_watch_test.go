package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/drup/platform/internal/accesspolicy"
	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/requestbudget"
	"github.com/google/uuid"
)

func TestApprovalWatchLiveCommitAndDecision(t *testing.T) {
	db := adminDecisionsDB(t)
	ctx := context.Background()
	closeListener := approvalUpdates.listen(os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	defer closeListener(ctx)
	user := func(mobile, role string) string {
		var id string
		if err := db.QueryRow(`INSERT INTO users(mobile,full_name,role,is_active) VALUES($1,'Watch fixture','customer',true)
 ON CONFLICT(mobile) DO UPDATE SET is_active=true RETURNING id`, mobile).Scan(&id); err != nil {
			t.Fatal(err)
		}
		if _, err := db.Exec(`INSERT INTO user_capabilities(user_id,capability,source_type) VALUES($1,$2,'test') ON CONFLICT(user_id,capability) DO UPDATE SET status='active'`, id, role); err != nil {
			t.Fatal(err)
		}
		return id
	}
	admin := user(accesspolicy.SuperAdminMobiles()[0], "super_admin")
	owner := user(fmt.Sprintf("0900%07d", uuid.New().ID()%1e7), "seller")
	store := "watch-" + uuid.NewString()[:8]
	if _, err := db.Exec(`INSERT INTO stores(id,slug,name,owner_name,owner_user_id) VALUES($1,$1,'Old shop','Owner',$2)`, store, owner); err != nil {
		t.Fatal(err)
	}
	// Wait for the dedicated listener to finish connecting, using only this test DB.
	ready, unsubscribe := approvalUpdates.subscribe("test-" + store)
	defer unsubscribe()
	deadline := time.Now().Add(5 * time.Second)
	for {
		if _, err := db.Exec("SELECT pg_notify('approval_notice',$1)", "test-"+store); err != nil {
			t.Fatal(err)
		}
		select {
		case <-ready:
			goto connected
		case <-time.After(40 * time.Millisecond):
			if time.Now().After(deadline) {
				t.Fatal("listener did not start")
			}
		}
	}
connected:
	// Fail the outbox write for just this synthetic shop. The request must
	// roll back and the connected admin must not see a phantom alert.
	if _, err := db.Exec(fmt.Sprintf(`ALTER TABLE notification_outbox ADD CONSTRAINT watch_failure CHECK ((payload->>'store_id') IS DISTINCT FROM '%s') NOT VALID`, store)); err != nil {
		t.Fatal(err)
	}
	blocked, release := approvalUpdates.subscribe(admin)
	defer release()
	_, failure := repository.NewStoreRepository(db).RequestStoreIdentityChange(ctx, owner, store, "store_name", "Rollback test")
	if _, err := db.Exec("ALTER TABLE notification_outbox DROP CONSTRAINT watch_failure"); err != nil {
		t.Fatal(err)
	}
	if failure == nil || !strings.Contains(failure.Error(), "watch_failure") {
		t.Fatal("expected notification write failure")
	}
	var remaining int
	if err := db.QueryRow("SELECT count(*) FROM pending_approvals WHERE target_id=$1", store).Scan(&remaining); err != nil || remaining != 0 {
		t.Fatal("request persisted without its notification", err)
	}
	select {
	case <-blocked:
		t.Fatal("failed request woke the admin")
	case <-time.After(100 * time.Millisecond):
	}
	release()
	watch := func(role, id string) <-chan string {
		request := func(cursor string) string {
			r := httptest.NewRequest("GET", "/api/v1/"+role+"/notifications?after="+cursor, nil)
			r = r.WithContext(context.WithValue(ctx, userClaimsKey, &auth.UserClaims{UserID: id, Role: role}))
			w := httptest.NewRecorder()
			if role == "admin" {
				handleAdminNotifications(w, r, db)
			} else {
				handleSellerNotifications(w, r, db)
			}
			return w.Body.String()
		}
		var initial struct{ Notifications []struct{ ID string } }
		if err := json.Unmarshal([]byte(request("")), &initial); err != nil {
			t.Fatal(err)
		}
		cursor := "empty"
		if len(initial.Notifications) > 0 {
			cursor = initial.Notifications[0].ID
		}
		ch := make(chan string, 1)
		go func() { ch <- request(cursor) }()
		select {
		case <-ch:
			t.Fatal("returned without a new notification")
		case <-time.After(100 * time.Millisecond):
		}
		return ch
	}
	check := func(ch <-chan string, requestID, kind, detail string) {
		select {
		case data := <-ch:
			var result struct {
				Notifications []struct {
					Kind, Body string
					Payload    map[string]any
				}
			}
			if json.Unmarshal([]byte(data), &result) != nil || len(result.Notifications) == 0 {
				t.Fatal("missing notification")
			}
			n := result.Notifications[0]
			if n.Kind != kind || n.Payload["approval_id"] != requestID || !strings.Contains(n.Body, detail) {
				t.Fatalf("unexpected result for %s", kind)
			}
		case <-time.After(4 * time.Second):
			t.Fatal("notice missed commit wake-up")
		}
	}
	for i, status := range []string{"approved", "rejected"} {
		adminWait := watch("admin", admin)
		sellerWait := watch("seller", owner)
		change, err := repository.NewStoreRepository(db).RequestStoreIdentityChange(ctx, owner, store, "store_name", fmt.Sprintf("New shop %d", i))
		if err != nil {
			t.Fatal(err)
		}
		check(adminWait, change.ID, "store_change_requested", "")
		select {
		case <-sellerWait:
			t.Fatal("admin notification woke the seller")
		default:
		}
		response := reviewAdminDecision(db, change.ID, `{"status":"`+status+`","rejectionReason":"تکراری"}`)
		if response.Code != 200 {
			t.Fatal(response.Code)
		}
		if status == "approved" {
			check(sellerWait, change.ID, "store_change_approved", "New shop")
		} else {
			check(sellerWait, change.ID, "approval_rejected", "تکراری")
		}
	}
}

// Exercise the same deadline writer used in production. A quiet inbox is a
// normal response even if the cursor has not advanced during the wait.
func TestApprovalWatchIdleRequestBudget(t *testing.T) {
	db := adminDecisionsDB(t)
	for _, role := range []string{"seller", "admin"} {
		t.Run(role, func(t *testing.T) {
			t.Parallel()
			user := uuid.NewString()
			handler := handleSellerNotifications
			if role == "admin" {
				handler = handleAdminNotifications
			}
			cfg := requestbudget.DefaultConfig()
			serve := requestbudget.New(cfg)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handler(w, r, db) }))
			r := httptest.NewRequest(http.MethodGet, "/api/v1/"+role+"/notifications?after=empty", nil)
			r = r.WithContext(context.WithValue(r.Context(), userClaimsKey, &auth.UserClaims{UserID: user, Role: role}))
			w := httptest.NewRecorder()
			start := time.Now()
			serve.ServeHTTP(w, r)
			elapsed := time.Since(start)
			if w.Code != http.StatusOK || elapsed >= cfg.API || elapsed < time.Second {
				t.Fatalf("idle inbox returned HTTP %d in %v", w.Code, elapsed)
			}
			var result struct {
				Success       bool
				Notifications []json.RawMessage
				UnreadCount   int
			}
			if err := json.Unmarshal(w.Body.Bytes(), &result); err != nil || !result.Success || result.Notifications == nil || len(result.Notifications) != 0 || result.UnreadCount != 0 {
				t.Fatal("expected a successful empty inbox")
			}
			approvalUpdates.mu.Lock()
			_, subscribed := approvalUpdates.clients[user]
			approvalUpdates.mu.Unlock()
			if subscribed {
				t.Fatal("idle request left a subscription behind")
			}
		})
	}
}

func TestApprovalWaitBudget(t *testing.T) {
	if got := approvalWaitBudget(context.Background()); got != 6*time.Second {
		t.Fatalf("unbounded wait %v", got)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	if got := approvalWaitBudget(ctx); got <= 0 || got > 2*time.Second {
		t.Fatalf("shortened deadline: %v", got)
	}
	short, stop := context.WithTimeout(context.Background(), time.Second)
	defer stop()
	if approvalWaitBudget(short) != 0 {
		t.Fatal("insufficient time for inbox read")
	}
	cancel()
	if approvalWaitBudget(ctx) != 0 {
		t.Fatal("canceled request should not wait")
	}
}
