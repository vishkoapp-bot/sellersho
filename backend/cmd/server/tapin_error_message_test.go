package main

import (
	"strings"
	"testing"

	"github.com/drup/platform/internal/tapin"
)

func TestTapinProviderMessageUsesOnlyKnownStatuses(t *testing.T) {
	secret := "jwt-super-secret-must-never-reach-a-browser"
	tests := []struct {
		status int
		want   string
	}{
		{tapin.StatusTokenNotFound, "توکن تاپین این فروشگاه معتبر نیست"},
		{tapin.StatusForbidden, "مجوز این عملیات"},
		{tapin.StatusNoShopSelected, "شناسهٔ فروشگاه تاپین معتبر نیست"},
		{tapin.StatusServiceNotActivated, "سرویس تیپاکس"},
		{99999, "تاپین این درخواست را تأیید نکرد"},
	}
	for _, tt := range tests {
		got := tapinProviderMessage(tt.status)
		if !strings.Contains(got, tt.want) {
			t.Fatalf("status %d message = %q, want it to contain %q", tt.status, got, tt.want)
		}
		if strings.Contains(got, secret) {
			t.Fatalf("status %d leaked provider text", tt.status)
		}
	}
}
