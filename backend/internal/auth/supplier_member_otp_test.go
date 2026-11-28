package auth

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/drup/platform/internal/ippanel"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
	"github.com/google/uuid"
)

func TestSupplierMemberOTPExpiresAndLimitsAttempts(t *testing.T) {
	ctx := context.Background()
	cache := testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))
	codes := make(chan string, 8)
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Params map[string]string `json:"params"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil {
			t.Error("invalid synthetic SMS request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		codes <- body.Params["code"]
		_, _ = w.Write([]byte(`{"meta":{"status":true},"data":{"message_outbox_ids":["supplier-otp-expiry-fixture"]}}`))
	}))
	defer upstream.Close()
	otp := NewOTPService(&repository.RedisClient{Client: cache}, "test")
	otp.ConfigureSMS(ippanel.New(upstream.URL, "synthetic", "synthetic"), "synthetic", nil)

	for _, tc := range []struct {
		name, mobile string
		expire       bool
	}{
		{"expired", "09120000599", true},
		{"five failures", "09120000600", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			const supplier, role = "synthetic-supplier", "orders"
			manager := uuid.NewString()
			keys := supplierMemberOTPKeys(supplier, manager, tc.mobile, role)
			t.Cleanup(func() { _ = cache.Del(ctx, keys...).Err() })
			if err := otp.SendSupplierMemberOTP(ctx, supplier, manager, tc.mobile, role); err != nil || len(codes) != 1 {
				t.Fatalf("invite code was not delivered once: %v", err)
			}
			code := <-codes
			ttl, err := cache.TTL(ctx, keys[0]).Result()
			if err != nil || ttl < 295*time.Second || ttl > 300*time.Second {
				t.Fatalf("invite code expiration = %v, want five minutes, err=%v", ttl, err)
			}
			if err := otp.SendSupplierMemberOTP(ctx, supplier, manager, "09120000601", role); !errors.Is(err, ErrOTPCooldown) {
				t.Fatalf("changing the recipient bypassed sender cooldown: %v", err)
			}
			if err := otp.SendSupplierMemberOTP(ctx, supplier, uuid.NewString(), tc.mobile, role); !errors.Is(err, ErrOTPCooldown) {
				t.Fatalf("changing the manager bypassed recipient cooldown: %v", err)
			}
			if len(codes) != 0 {
				t.Fatal("cooldown sent an extra SMS")
			}
			if tc.expire {
				if err := cache.ExpireAt(ctx, keys[0], time.Now().Add(-time.Second)).Err(); err != nil {
					t.Fatal("could not advance the fixture's expiration", err)
				}
			} else {
				for range 5 {
					if verified, err := otp.VerifySupplierMemberOTP(ctx, supplier, manager, tc.mobile, role, "000000"); err != nil || verified {
						t.Fatalf("invalid code result: verified=%t, err=%v", verified, err)
					}
				}
			}
			if verified, err := otp.VerifySupplierMemberOTP(ctx, supplier, manager, tc.mobile, role, code); err != nil || verified {
				t.Fatalf("expired or exhausted correct code accepted: verified=%t, err=%v", verified, err)
			}
		})
	}
}
