package payment

import (
	"context"
	"errors"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"
)

const baleAPIHost = "tapi.bale.ai"

type baleLookup func(context.Context) ([]netip.Addr, error)

func newBaleTransport() *http.Transport {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	// Expire idle connections before the poller's three-second error backoff
	// ends. A stale HTTP/2 connection could otherwise bypass DNS indefinitely.
	tr.IdleConnTimeout = 2 * time.Second
	// These are the authoritative DNS servers for bale.ai (ns.sotoon53.com
	// and b.ns.sotoon53.com), not addresses of the payment gateway.
	lookup := baleLookupWithFallback(func(ctx context.Context) ([]netip.Addr, error) {
		return net.DefaultResolver.LookupNetIP(ctx, "ip", baleAPIHost)
	}, baleAuthority("194.34.163.53:53"), baleAuthority("185.166.104.53:53"))
	tr.DialContext = baleDialContext(lookup, tr.DialContext)
	return tr
}

// An authoritative server can return a CNAME without the target's A record.
// Query each name explicitly, without search suffixes or out-of-zone lookups.
func baleAuthority(server string) baleLookup {
	r := &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, network, server)
	}}
	return func(ctx context.Context) ([]netip.Addr, error) {
		name := baleAPIHost + "."
		for range 4 {
			target, err := r.LookupCNAME(ctx, name)
			if err != nil {
				return nil, err
			}
			target = strings.ToLower(target)
			if !strings.HasSuffix(target, ".bale.ai.") {
				return nil, errors.New("unexpected Bale DNS alias")
			}
			ips, err := r.LookupNetIP(ctx, "ip4", target)
			if err == nil || target == name || ctx.Err() != nil {
				return ips, err
			}
			name = target
		}
		return nil, errors.New("too many Bale DNS aliases")
	}
}

var sharedIPv4 = netip.MustParsePrefix("100.64.0.0/10")

func balePublicIPs(ips []netip.Addr) []netip.Addr {
	var public []netip.Addr
	for _, ip := range ips {
		ip = ip.Unmap()
		if ip.IsGlobalUnicast() && !ip.IsPrivate() && !sharedIPv4.Contains(ip) {
			public = append(public, ip)
		}
	}
	return public
}

// Resolve only on new connections. A stalled system resolver must leave time
// for DNS failover, the TLS handshake and the provider's two-second long poll.
func baleLookupWithFallback(primary baleLookup, backups ...baleLookup) baleLookup {
	return func(ctx context.Context) ([]netip.Addr, error) {
		first, cancel := context.WithTimeout(ctx, 600*time.Millisecond)
		ips, err := primary(first)
		cancel()
		if err == nil {
			if valid := balePublicIPs(ips); len(valid) != 0 {
				return valid, nil
			}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		fallback, stop := context.WithTimeout(ctx, time.Second)
		defer stop()
		results := make(chan []netip.Addr, len(backups))
		for _, lookup := range backups {
			go func() {
				resolved, err := lookup(fallback)
				if err != nil {
					resolved = nil
				}
				results <- balePublicIPs(resolved)
			}()
		}
		for range backups {
			select {
			case <-fallback.Done():
				return nil, fallback.Err()
			case valid := <-results:
				if len(valid) != 0 {
					return valid, nil
				}
			}
		}
		return nil, errors.New("Bale DNS unavailable")
	}
}

type dialFunc func(context.Context, string, string) (net.Conn, error)

// Only the TCP destination changes. net/http retains the original HTTPS URL,
// SNI and certificate checks. Never replay a payment request to retry DNS.
func baleDialContext(lookup baleLookup, dial dialFunc) dialFunc {
	return func(ctx context.Context, network, address string) (net.Conn, error) {
		if address != baleAPIHost+":443" {
			return dial(ctx, network, address)
		}
		ips, err := lookup(ctx)
		if err != nil {
			return nil, err
		}
		ctx, stop := context.WithTimeout(ctx, 1600*time.Millisecond)
		defer stop()
		for _, ip := range ips {
			attempt, cancel := context.WithTimeout(ctx, time.Second)
			conn, err := dial(attempt, network, net.JoinHostPort(ip.String(), "443"))
			cancel()
			if err == nil {
				return conn, nil
			}
			if ctx.Err() != nil {
				return nil, ctx.Err()
			}
		}
		return nil, errors.New("Bale connection unavailable")
	}
}
