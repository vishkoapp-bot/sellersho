package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"
	"sync"
	"time"

	"github.com/lib/pq"
)

// One LISTEN connection per application, never one DB connection per browser.
// Only the authenticated recipient is woken. Data is still read through the
// normal role-scoped notification query, including on reconnect and timeout.
type approvalWatch struct {
	mu      sync.Mutex
	clients map[string]map[chan struct{}]bool
}

var approvalUpdates = &approvalWatch{}

func (a *approvalWatch) subscribe(user string) (<-chan struct{}, func()) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.clients == nil {
		a.clients = make(map[string]map[chan struct{}]bool)
	}
	if a.clients[user] == nil {
		a.clients[user] = make(map[chan struct{}]bool)
	}
	ch := make(chan struct{}, 1)
	a.clients[user][ch] = true
	return ch, func() {
		a.mu.Lock()
		defer a.mu.Unlock()
		delete(a.clients[user], ch)
		if len(a.clients[user]) == 0 {
			delete(a.clients, user)
		}
	}
}

func (a *approvalWatch) wake(user string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	for ch := range a.clients[user] {
		select {
		case ch <- struct{}{}:
		default:
		}
	}
}

func (a *approvalWatch) listen(url string) func(context.Context) error {
	l := pq.NewListener(url, time.Second, 15*time.Second, nil)
	go func() {
		if err := l.Listen("approval_notice"); err != nil {
			log.Print("approval watch offline; using periodic refresh")
			return
		}
		for event := range l.Notify {
			if event != nil {
				a.wake(event.Extra)
			}
		}
	}()
	return func(context.Context) error { return l.Close() }
}

func waitForApproval(w http.ResponseWriter, r *http.Request, db *sql.DB, user string, seller bool) {
	w.Header().Set("Cache-Control", "private, no-store")
	after := r.URL.Query().Get("after")
	if after == "" {
		return
	}
	changed, unsubscribe := approvalUpdates.subscribe(user)
	defer unsubscribe()
	// Subscribe before checking the cursor so changes between HTTP requests
	// cannot be lost. Release the query connection before waiting.
	filter, args := inboxPanelFilter("admin")
	if seller {
		filter, args = sellerNotificationFilter()
	}
	var latest string
	err := db.QueryRowContext(r.Context(), `SELECT id FROM notification_outbox WHERE recipient_user_id=$1::uuid`+
		filter+` ORDER BY created_at DESC,id DESC LIMIT 1`, append([]any{user}, args...)...).Scan(&latest)
	if err == sql.ErrNoRows {
		latest = "empty"
	} else if err != nil {
		return
	}
	if latest != after {
		return
	}
	// Leave time for the inbox queries and JSON response. The request
	// deadline also includes authentication and the cursor query above.
	wait := approvalWaitBudget(r.Context())
	if wait <= 0 {
		return
	}
	timer := time.NewTimer(wait)
	defer timer.Stop()
	select {
	case <-changed:
	case <-timer.C:
	case <-r.Context().Done():
	}
}

func approvalWaitBudget(ctx context.Context) time.Duration {
	const maxWait = 6 * time.Second
	const responseReserve = 2 * time.Second
	if ctx.Err() != nil {
		return 0
	}
	if deadline, ok := ctx.Deadline(); ok {
		return max(0, min(maxWait, time.Until(deadline)-responseReserve))
	}
	return maxWait
}
