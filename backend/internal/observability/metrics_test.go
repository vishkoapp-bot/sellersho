package observability

import (
	"context"
	"fmt"
	"github.com/drup/platform/internal/testdb"
	"github.com/redis/go-redis/v9"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestHTTPBoundedLabelsAndCorrelation(t *testing.T) {
	m := New()
	mux := http.NewServeMux()
	mux.HandleFunc("/api/v1/orders/", func(w http.ResponseWriter, r *http.Request) {
		if RequestID(r.Context()) == "" {
			t.Error("missing correlation")
		}
		io.Copy(io.Discard, r.Body)
		w.WriteHeader(409)
		w.Write([]byte("no"))
	})
	h := m.HTTP(mux, mux)
	for i := 0; i < 1000; i++ {
		r := httptest.NewRequest("POST", fmt.Sprintf("/api/v1/orders/private-%d?token=SECRET", i), strings.NewReader("abc"))
		r.Header.Set("Authorization", "SECRET")
		r.Header.Set("X-Request-ID", "untrusted\nSECRET")
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		if len(w.Header().Get("X-Request-ID")) != 32 {
			t.Fatal("unsafe request id")
		}
	}
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	s := w.Body.String()
	for _, v := range []string{"SECRET", "private-", "token", "Authorization"} {
		if strings.Contains(s, v) {
			t.Fatalf("leaked %s", v)
		}
	}
	for _, v := range []string{`route="/api/v1/orders/*"`, `status="409"`, ` 1000`, "sellersho_http_duration_seconds_bucket", "sellersho_http_request_bytes_total", "sellersho_http_response_bytes_total"} {
		if !strings.Contains(s, v) {
			t.Fatalf("missing %s", v)
		}
	}
	if len(m.http) > 1 {
		t.Fatal("unbounded routes")
	}
}
func TestMetricsListenerRejectsNonLoopback(t *testing.T) {
	// Pinned NEW contract (OBS-01 deploy-fix, 2026-11-18): the metrics
	// listener may bind literal loopback OR all interfaces (0.0.0.0) —
	// the safety boundary moved from the in-container bind to the host
	// loopback-only publish, because a loopback-bound socket is
	// unreachable at the container's eth0 IP and Docker publishing
	// forwards exactly there. Still rejected: a missing host, any
	// hostname (loopback names included — names are not a bind
	// guarantee), any specific non-loopback IP, and the IPv6
	// unspecified address (no IPv6 listener is configured anywhere).
	for _, a := range []string{":9090", "localhost:9090", "example.com:9090", "192.168.1.10:9090", "172.18.0.2:9090", "[::]:9090"} {
		if ValidateListenAddress(a) == nil {
			t.Fatalf("allowed %s", a)
		}
	}
	for _, a := range []string{"127.0.0.1:9090", "0.0.0.0:9090", "[::1]:9090"} {
		if e := ValidateListenAddress(a); e != nil {
			t.Fatalf("rejected %s: %v", a, e)
		}
	}
}

func TestMetricsListenerAllowsAllInterfacesBind(t *testing.T) {
	// The production bind (main.go) must actually listen on 0.0.0.0.
	m := New()
	srv, err := m.Start("0.0.0.0:0")
	if err != nil {
		t.Fatalf("Start(0.0.0.0:0) failed: %v", err)
	}
	defer srv.Close()
}
func TestUnknownOperationCannotGrowMetrics(t *testing.T) {
	m := New()
	for i := 0; i < 1000; i++ {
		m.Observe("redis", fmt.Sprint(i), "success", 0)
	}
	if len(m.ops) != 1 {
		t.Fatal("unbounded operations")
	}
}
func TestCancellationAndPanicAreRecorded(t *testing.T) {
	m := New()
	mux := http.NewServeMux()
	mux.HandleFunc("/panic", func(http.ResponseWriter, *http.Request) { panic("secret") })
	func() {
		defer func() { recover() }()
		m.HTTP(mux, mux).ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/panic", nil))
	}()
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	if !strings.Contains(w.Body.String(), `status="500"`) {
		t.Fatal("panic not recorded")
	}
}

func TestRedisHookRedactsArguments(t *testing.T) {
	m := New()
	h := RedisHook{Registry: m}
	cmd := redis.NewCmd(context.Background(), "eval", "SECRET", 0, "private-key")
	err := h.ProcessHook(func(context.Context, redis.Cmder) error { return context.DeadlineExceeded })(context.Background(), cmd)
	if err == nil {
		t.Fatal("error swallowed")
	}
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	s := w.Body.String()
	if strings.Contains(s, "SECRET") || strings.Contains(s, "private-key") || !strings.Contains(s, `operation="eval"`) {
		t.Fatal("script instrumentation invalid")
	}
}
func TestDependencyCollectionMigratedDatabase(t *testing.T) {
	db, e := testdb.Open(t, os.Getenv("SELLERSHO_TEST_DATABASE_URL"))
	if e != nil {
		t.Fatal(e)
	}
	m := New()
	m.SetDB(db)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { m.PollDependencies(ctx, nil); close(done) }()
	deadline := time.Now().Add(5 * time.Second)
	for {
		m.mu.Lock()
		_, ok := m.gauges["worker_expiry_last_success_timestamp_seconds"]
		m.mu.Unlock()
		if ok {
			break
		}
		if time.Now().After(deadline) {
			cancel()
			t.Fatal("database collection missing")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	for _, v := range []string{"sellersho_db_wait_seconds_total", "sellersho_pg_locked", "sellersho_postgres_up 1", "sellersho_worker_expiry_last_success_timestamp_seconds"} {
		if !strings.Contains(w.Body.String(), v) {
			t.Fatalf("missing %s", v)
		}
	}
}

// TestEDGE01DomainAllowMetrics (EDGE-01 step 1): the allow outcome
// counter, the allow-handler latency histogram and the allow DB-query
// counter are exposed on :9090 with bounded labels only. An unknown
// outcome is dropped and never grows a series.
func TestEDGE01DomainAllowMetrics(t *testing.T) {
	m := New()
	// Series exist at zero before any allow call (reconciliation
	// target: the domain_allow HTTP class counter).
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	s := w.Body.String()
	for _, v := range []string{
		`sellersho_domain_allow_total{outcome="allowed"} 0`,
		`sellersho_domain_allow_total{outcome="denied"} 0`,
		`sellersho_domain_allow_total{outcome="error"} 0`,
		`sellersho_domain_allow_db_queries_total 0`,
		// EDGE-01 step 3: cache series exist at zero from boot.
		`sellersho_domain_allow_cache_hits_total 0`,
		`sellersho_domain_allow_cache_misses_total 0`,
		`sellersho_domain_allow_cache_evictions_total 0`,
	} {
		if !strings.Contains(s, v) {
			t.Fatalf("missing zero series %s", v)
		}
	}
	if strings.Contains(s, "sellersho_domain_allow_duration_seconds_count") {
		t.Fatal("allow histogram must not exist before any observation")
	}
	m.RecordDomainAllow("allowed")
	m.RecordDomainAllow("allowed")
	m.RecordDomainAllow("denied")
	m.RecordDomainAllow("error")
	m.RecordDomainAllow("bogus-outcome")
	m.RecordDomainAllowDBQuery()
	m.RecordDomainAllowDBQuery()
	m.RecordDomainAllowDBQuery()
	m.RecordDomainAllowCacheHit()
	m.RecordDomainAllowCacheHit()
	m.RecordDomainAllowCacheMiss()
	m.RecordDomainAllowCacheEviction()
	m.ObserveDomainAllow(1 * time.Millisecond)
	m.ObserveDomainAllow(2 * time.Millisecond)
	w = httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	s = w.Body.String()
	for _, v := range []string{
		`sellersho_domain_allow_total{outcome="allowed"} 2`,
		`sellersho_domain_allow_total{outcome="denied"} 1`,
		`sellersho_domain_allow_total{outcome="error"} 1`,
		`sellersho_domain_allow_db_queries_total 3`,
		`sellersho_domain_allow_cache_hits_total 2`,
		`sellersho_domain_allow_cache_misses_total 1`,
		`sellersho_domain_allow_cache_evictions_total 1`,
		`sellersho_domain_allow_duration_seconds_count 2`,
		// Sum is 3 ms; only the 0.00x prefix is asserted because the
		// exact %g spelling of a float64 second-sum is rounding-shaped.
		`sellersho_domain_allow_duration_seconds_sum 0.00`,
		`sellersho_domain_allow_duration_seconds_bucket{le="0.005"} 2`,
		`sellersho_domain_allow_duration_seconds_bucket{le="+Inf"} 2`,
	} {
		if !strings.Contains(s, v) {
			t.Fatalf("missing or wrong %s in:\n%s", v, s)
		}
	}
	if strings.Contains(s, "bogus-outcome") || strings.Contains(s, `outcome="other"`) {
		t.Fatal("unbounded outcome grew a series")
	}
}

func TestGetHitRatioCounters(t *testing.T) {
	m := New()
	h := RedisHook{Registry: m}
	ctx := context.Background()
	for _, err := range []error{nil, redis.Nil, context.DeadlineExceeded} {
		h.ProcessHook(func(context.Context, redis.Cmder) error { return err })(ctx, redis.NewCmd(ctx, "get", "private-key"))
	}
	miss := redis.NewCmd(ctx, "get", "private-key")
	miss.SetErr(redis.Nil)
	h.ProcessPipelineHook(func(context.Context, []redis.Cmder) error { return redis.Nil })(ctx, []redis.Cmder{miss, redis.NewCmd(ctx, "get", "private-key"), redis.NewCmd(ctx, "set", "private-key", "private-value")})
	w := httptest.NewRecorder()
	m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil))
	for _, want := range []string{"sellersho_redis_get_hits_total 2\n", "sellersho_redis_get_misses_total 2\n"} {
		if !strings.Contains(w.Body.String(), want) || strings.Contains(w.Body.String(), "private-") {
			t.Fatal(want)
		}
	}
}

type stalledScrape struct {
	*httptest.ResponseRecorder
	started, resume chan struct{}
}

func (w *stalledScrape) Write(b []byte) (int, error) {
	if w.started != nil {
		close(w.started)
		w.started = nil
		<-w.resume
	}
	return w.ResponseRecorder.Write(b)
}
func TestScrapeDoesNotBlockRequests(t *testing.T) {
	m := New()
	mux := http.NewServeMux()
	serve := m.HTTP(mux, mux)
	request := func() { serve.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest("GET", "/missing", nil)) }
	request()
	started, resume, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	w := &stalledScrape{httptest.NewRecorder(), started, resume}
	go func() { m.ServeHTTP(w, httptest.NewRequest("GET", "/metrics", nil)); close(done) }()
	<-started
	completed := make(chan struct{})
	go func() { request(); close(completed) }()
	select {
	case <-completed:
	case <-time.After(time.Second):
		t.Error("scrape blocked HTTP completion")
	}
	close(resume)
	<-done
	if !strings.Contains(w.Body.String(), "opclass=\"read\",le=\"+Inf\"} 1\n") {
		t.Error("histogram changed during scrape")
	}
}
