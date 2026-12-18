package main

import (
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/drup/platform/internal/contentpolicy"
)

// Reviews and moderation reasons are plain text. Reject contact information,
// links and executable snippets before storing anything, including names.
var (
	reviewLink    = regexp.MustCompile(`(?i)(?:[\p{L}\d-]+\.(?:شبکه|بازار|موقع)|[a-z0-9-]+\s*(?:\[dot\]|\(dot\)|\s+dot\s+|\s*\.\s+|\s+\.\s*)\s*(?:com|net|org|io|ir|me|co|shop|app|info|xyz)\b)`)
	reviewCode    = regexp.MustCompile(`(?i)(?:(?:print|exec)\s*\(|(?:select\s+.+\s+from|drop\s+table|insert\s+into|delete\s+from)\s+)`)
	reviewPhone   = regexp.MustCompile(`(?:\p{Nd}[\s().+_-]*){10,}`)
	reviewLetters = strings.NewReplacer("ي", "ی", "ى", "ی", "ك", "ک", "ۀ", "ه", "ة", "ه", "ـ", "", "\u200c", "")
)

func reviewPlainText(text string) bool {
	if !contentpolicy.ValidText(text, 1000) || strings.ContainsFunc(text, func(r rune) bool {
		return (unicode.IsControl(r) && r != '\n') || (unicode.Is(unicode.Cf, r) && r != '\u200c') || r == utf8.RuneError
	}) {
		return false
	}
	value := reviewLetters.Replace(strings.ToLower(text))
	return !reviewLink.MatchString(value) && !reviewCode.MatchString(value) && !reviewPhone.MatchString(value)
}

// Never fall back to a checkout recipient, account identifier or phone number.
func publicReviewName(name string) string {
	name = strings.Join(strings.Fields(name), " ")
	if name == legacyProfileName || utf8.RuneCountInString(name) < 2 || utf8.RuneCountInString(name) > 100 || !reviewPlainText(name) {
		return "خریدار"
	}
	for _, r := range name {
		if !unicode.IsLetter(r) && !unicode.IsMark(r) && r != ' ' && r != '\u200c' && r != '-' && r != '\'' {
			return "خریدار"
		}
	}
	if !strings.ContainsFunc(name, unicode.IsLetter) {
		return "خریدار"
	}
	return name
}

func reviewTextValid(text string, min, max int) bool {
	n := utf8.RuneCountInString(text)
	if n < min || n > max || !reviewPlainText(text) {
		return false
	}
	// Count letters independently of punctuation, elongations and whitespace.
	letters, run, repeat := 0, 0, 0
	var prev rune
	previousWord := ""
	for _, word := range strings.Fields(reviewLetters.Replace(strings.ToLower(text))) {
		if word == previousWord {
			repeat++
			if repeat >= 4 {
				return false
			}
		} else {
			repeat = 1
		}
		previousWord = word
		for _, r := range word {
			if unicode.IsLetter(r) {
				letters++
			}
			if r == prev {
				run++
				if run >= 7 {
					return false
				}
			} else {
				run = 1
			}
			prev = r
		}
	}
	return letters >= 3
}

func reviewFingerprint(text string) string {
	canonical := strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) {
			return unicode.ToLower(r)
		}
		return -1
	}, reviewLetters.Replace(text))
	sum := sha256.Sum256([]byte(canonical))
	return hex.EncodeToString(sum[:])
}
