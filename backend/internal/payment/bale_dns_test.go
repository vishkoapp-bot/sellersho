package payment

import (
	"bytes"
	"context"
	"crypto/tls"
	"encoding/binary"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"sync/atomic"
	"testing"
	"time"
)

// Model an authority that sends only the alias on the first query. No
// recursive resolver or public network is available in this test.
func TestBaleAuthorityFollowsInZoneAliasOnly(t *testing.T) {
	for _, tc := range []struct {
		name, target string
		valid        bool
	}{
		{"in zone", "\x07gateway\x02bh\x04bale\x02ai\x00", true},
		{"outside zone", "\x07gateway\x07invalid\x00", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			udp, err := net.ListenPacket("udp4", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			done := make(chan struct{})
			defer func() { udp.Close(); <-done }()
			go func() {
				defer close(done)
				var buf [1500]byte
				for {
					n, from, err := udp.ReadFrom(buf[:])
					if err != nil {
						return
					}
					// Preserve the ID and question, strip the EDNS additional section.
					end := 12 + bytes.IndexByte(buf[12:n], 0) + 1
					if end <= 12 || end+4 > n {
						continue
					}
					query := string(buf[12:end])
					recordType := byte(5) // CNAME
					data := []byte(tc.target)
					if query != "\x04tapi\x04bale\x02ai\x00" {
						if !tc.valid || query != tc.target {
							t.Errorf("unexpected follow-up query %q", query)
							return
						}
						recordType, data = 1, []byte{192, 0, 2, 7}
					}
					response := append([]byte{}, buf[:end+4]...)
					binary.BigEndian.PutUint16(response[2:4], 0x8400) // authoritative response
					binary.BigEndian.PutUint16(response[6:8], 1)
					binary.BigEndian.PutUint16(response[10:12], 0)
					response = append(response, 0xc0, 12, 0, recordType, 0, 1, 0, 0, 0, 30, 0, byte(len(data)))
					udp.WriteTo(append(response, data...), from)
				}
			}()
			ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
			defer cancel()
			got, err := baleAuthority(udp.LocalAddr().String())(ctx)
			if tc.valid && (err != nil || len(got) != 1 || got[0].String() != "192.0.2.7") {
				t.Fatalf("alias lookup: %v %v", got, err)
			}
			if !tc.valid && (err == nil || ctx.Err() != nil || len(got) != 0) {
				t.Fatalf("out-of-zone alias: %v %v", got, err)
			}
		})
	}
}

func TestBaleDNSFallbackDoesNotRepeatInvoiceAfterLostReply(t *testing.T) {
	var calls atomic.Int32
	service := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.Method != http.MethodPost || r.URL.Path != "/sendInvoice" {
			t.Error("unexpected request")
		}
		// The provider consumed the invoice, then closed before acknowledgement.
		_, _ = io.Copy(io.Discard, r.Body)
		panic(http.ErrAbortHandler)
	}))
	defer service.Close()
	tr := newBaleTransport()
	tr.Proxy = nil
	dial := baleDialContext(baleLookupWithFallback(testBaleLookup(""), testBaleLookup("192.0.2.7")), func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != "192.0.2.7:443" {
			return nil, errors.New("unexpected fallback address")
		}
		return (&net.Dialer{}).DialContext(ctx, network, service.Listener.Addr().String())
	})
	tr.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		return dial(ctx, network, baleAPIHost+":443")
	}
	client := &BaleClient{http: &http.Client{Transport: tr, Timeout: 3 * time.Second}, endpoint: service.URL + "/"}
	err := client.SendInvoice(context.Background(), 42, "fixture", "fixture", 100)
	if !errors.Is(err, ErrBaleUnavailable) || calls.Load() != 1 {
		t.Fatalf("lost response: %v, invoices received: %d", err, calls.Load())
	}
}

func testBaleLookup(ip string) baleLookup {
	return func(context.Context) ([]netip.Addr, error) {
		if ip == "" {
			return nil, &net.DNSError{Err: "SERVFAIL", IsTemporary: true}
		}
		return []netip.Addr{netip.MustParseAddr(ip)}, nil
	}
}

func TestBaleDNSRechecksSystemAndHonorsAddressChanges(t *testing.T) {
	var system, backup string
	var calls atomic.Int32
	lookup := baleLookupWithFallback(func(ctx context.Context) ([]netip.Addr, error) {
		return testBaleLookup(system)(ctx)
	}, testBaleLookup(""), func(ctx context.Context) ([]netip.Addr, error) {
		calls.Add(1)
		return testBaleLookup(backup)(ctx)
	})
	for i, step := range []struct {
		system, backup, want string
		calls                int32
	}{
		{"192.0.2.1", "", "192.0.2.1", 0},
		{"", "192.0.2.2", "192.0.2.2", 1},
		{"", "192.0.2.3", "192.0.2.3", 2},
		{"192.0.2.4", "", "192.0.2.4", 2},
	} {
		system, backup = step.system, step.backup
		got, err := lookup(context.Background())
		if err != nil || len(got) != 1 || got[0].String() != step.want || calls.Load() != step.calls {
			t.Fatalf("step %d: %v, %v, backup calls %d", i, got, err, calls.Load())
		}
	}
}

func TestBaleDNSCancelsStalledResolver(t *testing.T) {
	stopped := make(chan struct{})
	wait := func(ctx context.Context) ([]netip.Addr, error) {
		<-ctx.Done()
		close(stopped)
		return nil, ctx.Err()
	}
	lookup := baleLookupWithFallback(testBaleLookup(""), wait, testBaleLookup("192.0.2.5"))
	if _, err := lookup(context.Background()); err != nil {
		t.Fatal(err)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("losing DNS query not canceled")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if _, err := lookup(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("canceled lookup: %v", err)
	}
}

func TestBaleDNSRejectsNonPublicAddressesAndFailsClosed(t *testing.T) {
	for _, ip := range []string{"", "::1", "127.0.0.1", "169.254.169.254", "0.0.0.0", "10.0.0.1", "100.64.0.1", "::ffff:192.168.1.1", "fd00::1", "fe80::1", "224.0.0.1"} {
		lookup := baleLookupWithFallback(testBaleLookup(ip), testBaleLookup(ip), testBaleLookup(""))
		dial := baleDialContext(lookup, func(context.Context, string, string) (net.Conn, error) {
			t.Fatalf("unexpected dial for %q", ip)
			return nil, nil
		})
		if _, err := dial(context.Background(), "tcp", baleAPIHost+":443"); err == nil {
			t.Fatalf("accepted %q", ip)
		}
	}
}

func TestBaleDialOnlyChangesBaleHTTPS(t *testing.T) {
	for _, addr := range []string{"postgres:5432", "edge.ippanel.com:443", "tapi.bale.ai:80", "tapi.bale.ai.invalid:443"} {
		called := false
		dial := baleDialContext(func(context.Context) ([]netip.Addr, error) {
			t.Fatal("looked up unrelated destination")
			return nil, nil
		}, func(_ context.Context, network, got string) (net.Conn, error) {
			called = true
			if got != addr || network != "tcp" {
				t.Errorf("unexpected destination %q", got)
			}
			return nil, net.ErrClosed
		})
		if _, err := dial(context.Background(), "tcp", addr); err != net.ErrClosed || !called {
			t.Fatal("unrelated connection changed")
		}
	}
}

func TestBalePollAfterBackoffResolvesAgain(t *testing.T) {
	var calls, lookups atomic.Int32
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.ProtoMajor != 2 || r.URL.Path != "/getUpdates" {
			t.Error("expected HTTP/2 poll")
		}
		if calls.Add(1) == 1 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = io.WriteString(w, `{"ok":true,"result":[]}`)
	}))
	server.EnableHTTP2 = true
	server.StartTLS()
	defer server.Close()
	tr := newBaleTransport()
	tr.Proxy = nil
	tr.TLSClientConfig = server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	tr.TLSClientConfig.ServerName = "example.com" // httptest certificate
	tr.DialContext = baleDialContext(func(ctx context.Context) ([]netip.Addr, error) {
		lookups.Add(1)
		return testBaleLookup("192.0.2.7")(ctx)
	}, func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	})
	defer tr.CloseIdleConnections()
	client := &BaleClient{http: &http.Client{Transport: tr, Timeout: 3 * time.Second}, endpoint: "https://" + baleAPIHost + "/"}
	if _, err := client.GetUpdates(context.Background(), 0); !errors.Is(err, ErrBaleUnavailable) {
		t.Fatal("expected failed first poll")
	}
	time.Sleep(3 * time.Second) // existing pollWithLock error backoff
	if _, err := client.GetUpdates(context.Background(), 0); err != nil || lookups.Load() != 2 || calls.Load() != 2 {
		t.Fatalf("poll after backoff: %v, %d lookups, %d calls", err, lookups.Load(), calls.Load())
	}
}

func TestBaleDNSFallbackStillVerifiesOriginalTLSName(t *testing.T) {
	var requests atomic.Int32
	server := httptest.NewUnstartedServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		requests.Add(1)
	}))
	server.Config.ErrorLog = log.New(io.Discard, "", 0)
	names := make(chan string, 2)
	server.TLS = &tls.Config{GetConfigForClient: func(hello *tls.ClientHelloInfo) (*tls.Config, error) {
		names <- hello.ServerName
		return nil, nil
	}}
	server.StartTLS()
	defer server.Close()
	// Trust the fixture certificate's signer but not its unrelated DNS name.
	tr := newBaleTransport()
	tr.Proxy = nil
	tr.TLSClientConfig = server.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	tr.DialContext = baleDialContext(baleLookupWithFallback(testBaleLookup(""), testBaleLookup("192.0.2.5")), func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != "192.0.2.5:443" {
			return nil, errors.New("wrong destination")
		}
		return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
	})
	client := &BaleClient{http: &http.Client{Transport: tr, Timeout: 3 * time.Second}, endpoint: "https://" + baleAPIHost + "/"}
	err := client.SendInvoice(context.Background(), 42, "fixture", "fixture", 100)
	if !errors.Is(err, ErrBaleUnavailable) || requests.Load() != 0 || len(names) != 1 || <-names != baleAPIHost {
		t.Fatalf("invalid TLS peer reached or original SNI lost: %v", err)
	}
}
