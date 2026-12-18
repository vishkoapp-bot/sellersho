package main

import (
	"context"
	"net"
	"strings"

	"github.com/drup/platform/internal/customdomain"
)

// Resolve the configured edge only when the DNS instructions are opened.
// User-entered hostnames are never queried here.
func sellerDomainIPs(ctx context.Context, r customdomain.Resolver, host string) (v4, v6 string) {
	dest := publicDomainDestination(host)
	if dest == "" {
		return
	}
	ips := []net.IPAddr{{IP: net.ParseIP(dest)}}
	if ips[0].IP == nil {
		var err error
		ips, err = r.LookupIPAddr(ctx, dest)
		if err != nil {
			return "", ""
		}
	}
	for _, a := range ips {
		if !a.IP.IsGlobalUnicast() || a.IP.IsPrivate() || a.IP.IsLoopback() || a.IP.IsLinkLocalUnicast() {
			continue
		}
		if a.IP.To4() != nil && v4 == "" {
			v4 = a.IP.String()
		} else if a.IP.To4() == nil && v6 == "" {
			v6 = a.IP.String()
		}
	}
	return
}

// Return only a public DNS record target. Never return an unchecked
// environment value, URL with credentials, or internal network address.
func publicDomainDestination(raw string) string {
	value := strings.TrimSpace(raw)
	if ip := net.ParseIP(value); ip != nil {
		if ip.IsGlobalUnicast() && !ip.IsPrivate() {
			return ip.String()
		}
		return ""
	}
	if domain, err := customdomain.Normalize(value); err == nil {
		return domain
	}
	return ""
}
