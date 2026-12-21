// Package dependencybudget bounds dependency calls and any configured admission wait.
package dependencybudget

import (
	"context"
	"errors"
	"fmt"
	"io"
	"math"
	"math/rand/v2"
	"net/http"
	"sync"
	"time"
)

var ErrOverloaded = errors.New("provider capacity unavailable")
var ErrAmbiguous = errors.New("provider outcome unknown")

type callError struct {
	cause     error
	ambiguous bool
}

func (e *callError) Error() string {
	if e.ambiguous {
		return "provider outcome unknown"
	}
	if errors.Is(e.cause, context.DeadlineExceeded) {
		return "provider deadline exceeded"
	}
	if errors.Is(e.cause, context.Canceled) {
		return "provider request cancelled"
	}
	return "provider request failed"
}
func (e *callError) Unwrap() error        { return e.cause }
func (e *callError) Is(target error) bool { return target == ErrAmbiguous && e.ambiguous }
func IsAmbiguous(err error) bool          { return errors.Is(err, ErrAmbiguous) }
func MarkAmbiguous(err error) error {
	if err == nil || IsAmbiguous(err) {
		return err
	}
	return &callError{cause: err, ambiguous: true}
}

type Policy struct {
	MaxInFlight            int
	MaxWaiting             int
	AdmissionWait          time.Duration
	Rate                   float64
	Burst                  int
	Budget                 time.Duration
	ReadAttemptTimeout     time.Duration
	MaxReadAttempts        int
	BackoffMin, BackoffMax time.Duration
	Observe                func(context.Context, string, time.Duration)
}

func DefaultPolicy(inflight, rate int) Policy {
	return Policy{MaxInFlight: inflight, Rate: float64(rate), Burst: rate, Budget: 5 * time.Second, ReadAttemptTimeout: 2 * time.Second, MaxReadAttempts: 2, BackoffMin: 100 * time.Millisecond, BackoffMax: 250 * time.Millisecond}
}

type Executor struct {
	policy  Policy
	slots   chan struct{}
	waiting chan struct{}
	turn    chan struct{}
	mu      sync.Mutex
	tokens  float64
	updated time.Time
}

func New(p Policy) *Executor {
	if p.MaxInFlight <= 0 || p.Rate <= 0 || p.Burst <= 0 || p.Budget <= 0 || p.ReadAttemptTimeout <= 0 || p.MaxReadAttempts < 1 || p.MaxReadAttempts > 2 || p.BackoffMin < 0 || p.BackoffMax < p.BackoffMin {
		panic("invalid dependency budget")
	}
	if p.MaxWaiting < 0 || p.AdmissionWait < 0 || (p.MaxWaiting > 0) != (p.AdmissionWait > 0) {
		panic("invalid dependency admission limits")
	}
	e := &Executor{policy: p, slots: make(chan struct{}, p.MaxInFlight), tokens: float64(p.Burst), updated: time.Now()}
	if p.MaxWaiting > 0 {
		e.waiting = make(chan struct{}, p.MaxWaiting)
		e.turn = make(chan struct{}, 1)
	}
	return e
}

type Reply struct {
	StatusCode int
	Header     http.Header
	Body       []byte
}

// takeToken returns zero when a dispatch is admitted, or the time until a
// token would next be available. The caller must recheck after waiting.
func (e *Executor) takeToken() time.Duration {
	e.mu.Lock()
	defer e.mu.Unlock()
	now := time.Now()
	e.tokens += now.Sub(e.updated).Seconds() * e.policy.Rate
	e.updated = now
	if e.tokens > float64(e.policy.Burst) {
		e.tokens = float64(e.policy.Burst)
	}
	if e.tokens < 1 {
		return time.Duration(math.Ceil((1 - e.tokens) / e.policy.Rate * float64(time.Second)))
	}
	e.tokens--
	return 0
}

func admissionError(parent context.Context) error {
	if err := parent.Err(); err != nil {
		return &callError{cause: err}
	}
	return ErrOverloaded
}

func (e *Executor) admit(parent context.Context) error {
	if e.waiting == nil {
		select {
		case e.slots <- struct{}{}:
			return nil
		default:
			return ErrOverloaded
		}
	}
	select {
	case e.waiting <- struct{}{}:
		defer func() { <-e.waiting }()
	default:
		return ErrOverloaded
	}
	ctx, cancel := context.WithTimeout(parent, e.policy.AdmissionWait)
	defer cancel()
	// Let one waiting request look for the next dispatch slot and token. Other
	// callers wait for their turn without polling the rate bucket.
	select {
	case e.turn <- struct{}{}:
		defer func() { <-e.turn }()
	case <-ctx.Done():
		return admissionError(parent)
	}
	select {
	case e.slots <- struct{}{}:
	case <-ctx.Done():
		return admissionError(parent)
	}
	for ctx.Err() == nil {
		wait := e.takeToken()
		if wait == 0 {
			return nil
		}
		timer := time.NewTimer(wait)
		select {
		case <-timer.C:
		case <-ctx.Done():
			timer.Stop()
		}
	}
	<-e.slots
	return admissionError(parent)
}

func classify(err error) string {
	switch {
	case err == nil:
		return "success"
	case errors.Is(err, ErrOverloaded):
		return "overloaded"
	case errors.Is(err, context.DeadlineExceeded):
		return "timeout"
	case errors.Is(err, context.Canceled):
		return "canceled"
	case IsAmbiguous(err):
		return "unknown"
	default:
		return "error"
	}
}
func (e *Executor) Do(parent context.Context, client *http.Client, makeRequest func(context.Context) (*http.Request, error), safeRead bool, maxBody int64) (reply Reply, err error) {
	start := time.Now()
	defer func() {
		if e.policy.Observe != nil {
			e.policy.Observe(parent, classify(err), time.Since(start))
		}
	}()
	if parent.Err() != nil {
		return reply, &callError{cause: parent.Err()}
	}
	if maxBody < 1 {
		return reply, &callError{cause: errors.New("invalid body limit")}
	}
	if err := e.admit(parent); err != nil {
		return reply, err
	}
	defer func() { <-e.slots }()
	ctx, cancel := context.WithTimeout(parent, e.policy.Budget)
	defer cancel()
	// Redirects can replay a POST or add uncounted outbound requests. Keep the
	// supplied transport and timeout, but own every dispatch in this loop.
	boundedClient := *client
	boundedClient.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	attempts := 1
	if safeRead {
		attempts = e.policy.MaxReadAttempts
	}
	for attempt := 0; attempt < attempts; attempt++ {
		if ctx.Err() != nil {
			return Reply{}, &callError{cause: ctx.Err()}
		}
		// A queued admission already took the first attempt's token.
		if (e.waiting == nil || attempt != 0) && e.takeToken() != 0 {
			return Reply{}, ErrOverloaded
		}
		duration := e.policy.Budget
		if safeRead {
			duration = e.policy.ReadAttemptTimeout
		}
		child, stop := context.WithTimeout(ctx, duration)
		req, buildErr := makeRequest(child)
		if buildErr != nil {
			stop()
			return Reply{}, &callError{cause: buildErr}
		}
		req = req.WithContext(child)
		response, callErr := boundedClient.Do(req)
		retry := false
		var body []byte
		if callErr == nil {
			body, callErr = io.ReadAll(io.LimitReader(response.Body, maxBody+1))
			response.Body.Close()
			if callErr == nil && int64(len(body)) > maxBody {
				stop()
				return Reply{}, &callError{cause: errors.New("provider response exceeded bound"), ambiguous: !safeRead}
			}
			if callErr == nil {
				reply = Reply{StatusCode: response.StatusCode, Header: response.Header.Clone(), Body: body}
				if response.StatusCode < 200 || response.StatusCode >= 300 {
					callErr = fmt.Errorf("provider HTTP status %d", response.StatusCode)
					retry = response.StatusCode == 408 || response.StatusCode == 429 || response.StatusCode >= 500
				}
			} else {
				retry = true
			}
		} else {
			retry = true
			if response != nil && response.Body != nil {
				response.Body.Close()
			}
		}
		stop()
		if callErr == nil {
			return reply, nil
		}
		if ctx.Err() != nil {
			callErr = ctx.Err()
		}
		// Once dispatched, an HTTP failure alone cannot prove a mutation did not
		// happen. Provider adapters may recognize explicit business rejections
		// only from a complete successful-HTTP acknowledgement.
		unknown := !safeRead
		err = &callError{cause: callErr, ambiguous: unknown}
		if !safeRead || !retry || attempt+1 >= attempts || ctx.Err() != nil {
			return reply, err
		}
		capDelay := e.policy.BackoffMin * time.Duration(1<<uint(attempt+1))
		if capDelay > e.policy.BackoffMax {
			capDelay = e.policy.BackoffMax
		}
		delay := e.policy.BackoffMin
		if capDelay > delay {
			delay += time.Duration(rand.Int64N(int64(capDelay-delay) + 1))
		}
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			timer.Stop()
			return Reply{}, &callError{cause: ctx.Err()}
		case <-timer.C:
		}
	}
	return reply, err
}
