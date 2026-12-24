package main

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/ippanel"
	"github.com/drup/platform/internal/repository"
	"github.com/drup/platform/internal/testredis"
)

func TestLoginOTPDeliveryUncertainKeepsVerificationAvailable(t *testing.T) {
	redis := &repository.RedisClient{Client: testredis.Open(t, os.Getenv("SELLERSHO_TEST_REDIS_URL"), os.Getenv("SELLERSHO_TEST_REDIS_TOKEN"))}
	var sends atomic.Int32
	var delivered atomic.Value
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct{ Params map[string]string }
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		if sends.Add(1) > 1 {
			_, _ = w.Write([]byte(`{"meta":{"status":false,"message":"fixture rejection"},"data":{}}`))
			return
		}
		delivered.Store(request.Params["code"])
		connection, _, err := w.(http.Hijacker).Hijack()
		if err == nil {
			_ = connection.Close()
		}
	}))
	defer provider.Close()
	service := auth.NewOTPService(redis, "production")
	service.ConfigureSMS(ippanel.New(provider.URL, "fixture", "fixture"), "fixture", nil)
	send := func(mobile string, expectedStatus int) map[string]any {
		t.Helper()
		recorder := httptest.NewRecorder()
		request := httptest.NewRequest(http.MethodPost, "/api/v1/auth/otp/send", strings.NewReader(`{"mobile":"`+mobile+`"}`))
		handleSendOTP(recorder, request, request.Context(), service)
		if recorder.Code != expectedStatus {
			t.Fatalf("send status = %d, want %d", recorder.Code, expectedStatus)
		}
		var response map[string]any
		if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
			t.Fatal(err)
		}
		return response
	}
	const mobile = "09120000271"
	first := send(mobile, http.StatusAccepted)
	if first["delivery"] != "pending" || first["success"] != true || first["expiresIn"] == float64(0) || first["code"] != nil {
		t.Fatal("uncertain delivery must permit verification without exposing the code")
	}
	if err := redis.Client.PExpire(context.Background(), "otp:cooldown:"+mobile, 8*time.Second).Err(); err != nil {
		t.Fatal(err)
	}
	retry := send(mobile, http.StatusTooManyRequests)
	if retry["code"] != "otp_resend_cooldown" || retry["delivery"] != "pending" || sends.Load() != 1 {
		t.Fatal("cooldown did not preserve the existing delivery attempt")
	}
	resendAfter, _ := retry["resendAfter"].(float64)
	expiresIn, _ := retry["expiresIn"].(float64)
	if resendAfter <= 0 || resendAfter > 8 || expiresIn <= resendAfter {
		t.Fatalf("expected separate Redis deadlines, expiry=%v resend=%v", expiresIn, resendAfter)
	}
	code, _ := delivered.Load().(string)
	if code == "" || !service.VerifyOTP(context.Background(), mobile, code) || service.VerifyOTP(context.Background(), mobile, code) {
		t.Fatal("delivered code must verify exactly once")
	}
	failed := send("09120000272", http.StatusBadGateway)
	if failed["code"] != "otp_delivery_failed" || failed["delivery"] != nil {
		t.Fatal("definitively rejected SMS must report a send failure")
	}
}
