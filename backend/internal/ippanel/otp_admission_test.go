package ippanel

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

func TestOTPAdmissionAbsorbsTwentyFiveConcurrentSendsAtExistingRate(t *testing.T) {
	original := otpBudget
	otpBudget = newOTPBudget()
	t.Cleanup(func() { otpBudget = original })

	var mu sync.Mutex
	var first, last time.Time
	calls := 0
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		mu.Lock()
		now := time.Now()
		if calls == 0 {
			first = now
		}
		calls++
		last = now
		mu.Unlock()
		io.WriteString(w, `{"meta":{"status":true},"data":{"message_outbox_ids":["fixture"]}}`)
	}))
	defer provider.Close()
	client := New(provider.URL, "fixture", "fixture")
	ctx, cancel := context.WithTimeout(context.Background(), 6*time.Second)
	defer cancel()

	const users = 25
	start := make(chan struct{})
	results := make(chan error, users)
	for i := 0; i < users; i++ {
		go func(index int) {
			<-start
			_, err := client.SendPattern(ctx, fmt.Sprintf("091200089%02d", index), "fixture", nil)
			results <- err
		}(i)
	}
	close(start)
	failed := 0
	for i := 0; i < users; i++ {
		if err := <-results; err != nil {
			failed++
		}
	}

	mu.Lock()
	count, paced := calls, last.Sub(first)
	mu.Unlock()
	if failed != 0 || count != users {
		t.Fatalf("burst: %d unsuccessful sends, %d provider calls for %d requests", failed, count, users)
	}
	// The initial eight sends can burst. At eight per second the remaining
	// seventeen cannot all leave in under two seconds, even on loopback.
	if paced < 2*time.Second {
		t.Fatalf("provider send rate increased: dispatched %d calls in %s", count, paced)
	}
}
