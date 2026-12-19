// Package contentpolicy defines the plain-text and media contract shared by
// seller settings, store templates, supplier uploads and the platform CMS.
package contentpolicy

import (
	"context"
	"database/sql"
	"errors"
	"regexp"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"
)

const LimitsPrefix = "storefrontLimits."

type Limits struct {
	BannerTitle, BannerSubtitle, Button, Tagline, Announcement, ShortDescription, LongDescription int
}

func DefaultLimits() Limits {
	return Limits{BannerTitle: 60, BannerSubtitle: 140, Button: 25, Tagline: 80, Announcement: 160, ShortDescription: 300, LongDescription: 1000}
}

// Maximums bound older stored content on reads. A later reduction of a
// configured limit applies to edits without erasing already published text.
func MaxLimits() Limits {
	return Limits{BannerTitle: 200, BannerSubtitle: 500, Button: 100, Tagline: 300, Announcement: 500, ShortDescription: 1500, LongDescription: 10000}
}

func (l *Limits) field(name string) *int {
	switch name {
	case "bannerTitle":
		return &l.BannerTitle
	case "bannerSubtitle":
		return &l.BannerSubtitle
	case "button":
		return &l.Button
	case "tagline":
		return &l.Tagline
	case "announcement":
		return &l.Announcement
	case "shortDescription":
		return &l.ShortDescription
	case "longDescription":
		return &l.LongDescription
	}
	return nil
}

func (l *Limits) Set(name, raw string) bool {
	maximum := MaxLimits()
	target := l.field(name)
	n, err := strconv.Atoi(raw)
	if target == nil || err != nil || n < 1 || n > *maximum.field(name) || strconv.Itoa(n) != raw {
		return false
	}
	*target = n
	return true
}

type Querier interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func LoadLimits(ctx context.Context, db Querier) (Limits, error) {
	limits := DefaultLimits()
	rows, err := db.QueryContext(ctx, `SELECT key, value FROM site_content WHERE key LIKE $1`, LimitsPrefix+"%")
	if err != nil {
		var pg *pq.Error
		if errors.As(err, &pg) && pg.Code == "42P01" {
			// Earlier installations without the optional CMS use the same defaults.
			return limits, nil
		}
		return limits, err
	}
	defer rows.Close()
	for rows.Next() {
		var key, value string
		if err := rows.Scan(&key, &value); err != nil {
			return limits, err
		}
		limits.Set(strings.TrimPrefix(key, LimitsPrefix), value)
	}
	return limits, rows.Err()
}

// All storefront text is rendered as text nodes. Also reject markup, inline
// code and contact details as content, even when they would render literally.
var codeSyntax = regexp.MustCompile("(?i)[<>`{}\\\\\\x00-\\x08\\x0b\\x0c\\x0e-\\x1f\\x7f\\x{202a}-\\x{202e}\\x{2066}-\\x{2069}]|" +
	`%(?:25)*(?:3c|3e|7b|7d|5c)|&(?:lt|gt|#0*(?:60|62)|#x0*3[ce]);|(?:javascript|vbscript|data|blob|file)\s*:|(?:\b(?:window|document|location|localStorage|globalThis|console)\s*[.\[]|\b(?:eval|alert|prompt|confirm|url|expression|fetch|import|require|function|setInterval|setTimeout)\s*\(|\bon[a-z]{3,}\s*=)|(?:^|[\s;])(?:color|background(?:-image|-color)?|display|position|font(?:-size|-family|-weight)?|width|height|margin|padding|box-shadow|border(?:-radius)?|z-index|transform|opacity)\s*:|(?:^|[\s;])(?:let|var|const|function)\s+[a-z_$]|@(?:import|media|font-face)\b`)

var contactSyntax = regexp.MustCompile(`(?i)@|//|(?:https?|ftp|mailto|tel|sms|whatsapp|tg|javascript)\s*(?::|%(?:25)*3a)|%(?:25)*2f%(?:25)*2f|www\s*\.|[\p{L}\d-]+(?:\.|%(?:25)*2e)(?:[a-z]{2,63}\b|ایران|xn--[a-z\d-]+)|(?:\d{1,3}\.){3}\d{1,3}|(?:\+?98|0098|0)[\s().-]*(?:[0-9][\s().-]*){10}|(?:^|[^\d])9(?:[\s().-]*[0-9]){9}(?:$|[^\d])`)

func normalizedText(text string) string {
	return strings.Map(func(r rune) rune {
		switch {
		case r >= '۰' && r <= '۹':
			return '0' + (r - '۰')
		case r >= '٠' && r <= '٩':
			return '0' + (r - '٠')
		case r >= '！' && r <= '～':
			return r - 0xfee0
		case r == '。' || r == '｡':
			return '.'
		case r >= 0x200b && r <= 0x200f || r == 0xfeff || r == 0x2060:
			return -1
		}
		return r
	}, text)
}

// PlainText is also used for platform-authored text where legitimate
// customer support phone numbers and email addresses are allowed.
func PlainText(text string, limit int) bool {
	return utf8.ValidString(text) && utf8.RuneCountInString(text) <= limit && !codeSyntax.MatchString(normalizedText(text))
}

func ValidText(text string, limit int) bool {
	return PlainText(text, limit) && !contactSyntax.MatchString(normalizedText(text))
}

func PublicText(text string, limit int) string {
	if ValidText(text, limit) {
		return text
	}
	return ""
}

var (
	localImage  = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9_-]{0,199}\.webp$`)
	accentColor = regexp.MustCompile(`^#[a-fA-F0-9]{6}$`)
)

func UploadPath(path, collection string) bool {
	name, ok := strings.CutPrefix(path, "/static/uploads/"+collection+"/")
	return ok && localImage.MatchString(name)
}

func ValidAccentColor(color string) bool { return accentColor.MatchString(color) }
