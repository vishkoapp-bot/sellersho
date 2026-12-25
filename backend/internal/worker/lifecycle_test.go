package worker

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/drup/platform/internal/jobrunner"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

func TestExpiredViewDedupeJobRegistered(t *testing.T) {
	for _, job := range NewBackgroundWorker(nil).jobs() {
		if job.ID == "view-dedupe-cleanup" && job.Period > 0 && job.Timeout > 0 && job.Run != nil {
			return
		}
	}
	t.Fatal("automatic cleanup of expired view tokens is not scheduled")
}

func TestViewDedupeCleanupKeepsRecentTokensAndCounters(t *testing.T) {
	db := jobDB(t)
	ctx := context.Background()
	key := uuid.NewString()
	jobExec(t, db, `INSERT INTO view_dedupe_daily (token_hash, kind, target_id, day)
		SELECT $1, 'store', $1, (NOW() AT TIME ZONE 'Asia/Tehran')::date - days
		FROM unnest(ARRAY[3,2,1,0]) AS offsets(days)`, key)
	jobExec(t, db, `INSERT INTO store_view_daily (store_slug, day, views)
		VALUES ($1, (NOW() AT TIME ZONE 'Asia/Tehran')::date - 3, 10)`, key)
	w := NewBackgroundWorker(db)
	t.Cleanup(w.Stop)
	if _, err := w.runner().Run(ctx, "view-dedupe-cleanup"); err != nil {
		t.Fatal(err)
	}
	var recent, expired, views int
	if err := db.QueryRow(`SELECT count(*) FILTER (WHERE day >= (NOW() AT TIME ZONE 'Asia/Tehran')::date - 2),
		count(*) FILTER (WHERE day < (NOW() AT TIME ZONE 'Asia/Tehran')::date - 2)
		FROM view_dedupe_daily WHERE target_id=$1`, key).Scan(&recent, &expired); err != nil || recent != 3 || expired != 0 {
		t.Fatalf("view tokens after cleanup: recent=%d expired=%d err=%v", recent, expired, err)
	}
	if err := db.QueryRow(`SELECT views FROM store_view_daily WHERE store_slug=$1`, key).Scan(&views); err != nil || views != 10 {
		t.Fatalf("aggregate history after cleanup: views=%d err=%v", views, err)
	}
}

func TestWorkerPreStartCancellationAndCompatibilityAdmission(t *testing.T) {
	db := jobDB(t)
	w := NewBackgroundWorker(db)
	w.SetFinanceRepository(repository.NewFinanceRepository(db))
	db.SetMaxOpenConns(1)
	conn, err := db.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	before := db.Stats().WaitCount
	done := make(chan error, 1)
	go func() { done <- w.RunDeliveryJob(context.Background()) }()
	until := time.Now().Add(time.Second)
	for db.Stats().WaitCount == before && time.Now().Before(until) {
		time.Sleep(time.Millisecond)
	}
	if db.Stats().WaitCount == before {
		t.Fatal("manual run did not reach actual pool wait")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 300*time.Millisecond)
	defer cancel()
	if err = w.StopContext(ctx); err != nil {
		t.Fatal("worker failed to cancel pre-Start admission", err)
	}
	if err = <-done; !errors.Is(err, context.Canceled) {
		t.Fatal("manual cancellation", err)
	}
	before = db.Stats().WaitCount
	late := make(chan struct{})
	go func() { defer close(late); w.ReleaseExpiredDeliveryLocks(); w.RunMonthlySettlementIfDue() }()
	select {
	case <-late:
	case <-time.After(150 * time.Millisecond):
		t.Fatal("exported compatibility methods bypass stopped Runner")
	}
	if db.Stats().WaitCount != before {
		t.Fatal("late compatibility admission reached SQL")
	}
	if _, err = w.runner().Run(context.Background(), "monthly-settlement"); !errors.Is(err, jobrunner.ErrStopped) {
		t.Fatal("late monthly admission", err)
	}
	w.Start()
	if err = w.StopContext(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestCompatibilityEntrypointsRespectDatabaseLease(t *testing.T) {
	db := jobDB(t)
	w := NewBackgroundWorker(db)
	w.SetFinanceRepository(repository.NewFinanceRepository(db))
	store := repository.JobStore{DB: db}
	for _, id := range []string{"delivery-lock-releaser", "monthly-settlement"} {
		ok, err := store.Acquire(context.Background(), id, "ops01-held", time.Minute)
		if err != nil || !ok {
			t.Fatal("fixture lease", id, ok, err)
		}
		defer store.Release(context.Background(), id, "ops01-held")
	}
	// Both tables can already contain valid history from earlier cycles.
	// Put a legacy record here so the regression does not depend on test order.
	var existing int64
	if err := db.QueryRow(`INSERT INTO job_runs (job_id, started_at, released)
		VALUES ('delivery-lock-releaser', NOW() - INTERVAL '1 day', 1) RETURNING id`).Scan(&existing); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobExec(t, db, `DELETE FROM job_runs WHERE id=$1`, existing) })
	readCounts := func() (outcomes, legacy int64) {
		t.Helper()
		if err := db.QueryRow(`SELECT (SELECT count(*) FROM background_job_outcomes),
			(SELECT count(*) FROM job_runs)`).Scan(&outcomes, &legacy); err != nil {
			t.Fatal(err)
		}
		return outcomes, legacy
	}
	before, legacyBefore := readCounts()
	w.ReleaseExpiredDeliveryLocks()
	w.RunMonthlySettlementIfDue()
	after, legacyAfter := readCounts()
	if before != after {
		t.Fatal("compatibility caller bypassed lease", before, after)
	}
	if legacyBefore != legacyAfter {
		t.Fatal("busy compatibility delivery wrote direct-cycle history", legacyBefore, legacyAfter)
	}
}

func TestDeliveryConfirmationKeepsGuardedConfiguredWindow(t *testing.T) {
	db := jobDB(t)
	f := seedJobFixture(t, db)
	seedJobOrders(t, db, f, 1, 3)
	jobExec(t, db, `UPDATE platform_settings SET return_window_days=13`)
	jobExec(t, db, `UPDATE orders SET status='shipped',shipped_at=NOW()-INTERVAL '21 days' WHERE id LIKE $1`, f.prefix+"%")
	jobExec(t, db, `UPDATE orders SET shipped_at=NOW()-INTERVAL '19 days' WHERE id=$1`, f.prefix+"2")
	tx, err := db.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback()
	if err = repository.LockOrderAccountsTx(context.Background(), tx, f.prefix+"3"); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(`SELECT set_config('sellersho.fin005_writer','v1',true)`); err != nil {
		t.Fatal(err)
	}
	if _, err = tx.Exec(`UPDATE orders SET profit_released=TRUE WHERE id=$1`, f.prefix+"3"); err != nil {
		t.Fatal(err)
	}
	if err = tx.Commit(); err != nil {
		t.Fatal(err)
	}
	w := NewBackgroundWorker(db)
	for i, id := range []string{f.prefix + "1", f.prefix + "2", f.prefix + "3"} {
		ok, err := w.confirmDelivery(context.Background(), id)
		if err != nil || ok != (i == 0) {
			t.Fatal("20-day/profit guard changed", id, ok, err)
		}
	}
	var days int
	var released bool
	if err := db.QueryRow(`SELECT EXTRACT(DAY FROM return_window_ends_at-confirmed_at)::int,profit_released FROM orders WHERE id=$1`, f.prefix+"1").Scan(&days, &released); err != nil || days != 13 || released {
		t.Fatal("configured return window or staged release changed", days, released, err)
	}
}
