package main

import (
	"context"
	"database/sql"
	"database/sql/driver"
	"errors"
	"log/slog"
	"math"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/drup/platform/internal/domain"
	"github.com/drup/platform/internal/payment"
	"github.com/drup/platform/internal/repository"
)

type balePayments struct {
	gateway   *payment.BaleClient
	orders    *repository.OrderRepository
	redis     *repository.RedisClient
	available atomic.Bool
}

func (b *balePayments) enabled() bool {
	return b != nil && b.available.Load()
}

func (b *balePayments) run(ctx context.Context, db *sql.DB) {
	settleCtx, stopSettlement := context.WithCancel(ctx)
	settlementDone := make(chan struct{})
	go func() {
		defer close(settlementDone)
		b.reconcile(settleCtx)
	}()
	defer func() {
		stopSettlement()
		<-settlementDone
	}()
	for ctx.Err() == nil {
		b.pollWithLock(ctx, db)
		if !waitForBale(ctx, 3*time.Second) {
			return
		}
	}
}

func (b *balePayments) pollWithLock(ctx context.Context, db *sql.DB) {
	conn, err := db.Conn(ctx)
	if err != nil {
		return
	}
	defer conn.Close()
	const lockID = 74249126522001
	var locked bool
	if err := conn.QueryRowContext(ctx, "SELECT pg_try_advisory_lock($1)", lockID).Scan(&locked); err != nil || !locked {
		return
	}
	defer func() {
		release, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		if _, err := conn.ExecContext(release, "SELECT pg_advisory_unlock($1)", lockID); err != nil {
			_ = conn.Raw(func(any) error { return driver.ErrBadConn })
		}
	}()
	defer b.available.Store(false)
	if err := b.gateway.ValidateBot(ctx); err != nil {
		if ctx.Err() == nil {
			slog.Warn("Bale payment bot identity could not be verified")
		}
		return
	}

	// Bale only acknowledges an update when a later offset is requested.
	// Acknowledge a successful payment only after its settlement is durable.
	var offset int64
	processed := make(map[int64]bool)
	for ctx.Err() == nil {
		// If the DB connection holding the session lock goes away, reacquire it
		// before requesting any more events.
		if conn.PingContext(ctx) != nil {
			return
		}
		updates, err := b.gateway.GetUpdates(ctx, offset)
		if err != nil {
			b.available.Store(false)
			if ctx.Err() == nil {
				slog.Warn("Bale payment updates unavailable")
				if !waitForBale(ctx, 3*time.Second) {
					return
				}
			}
			continue
		}
		b.available.Store(true)
		slices.SortFunc(updates, func(a, b payment.BaleUpdate) int {
			if a.ID < b.ID {
				return -1
			}
			if a.ID > b.ID {
				return 1
			}
			return 0
		})
		var retry bool
		offset, retry = b.processUpdates(ctx, updates, offset, processed)
		if retry || len(updates) == 0 {
			if !waitForBale(ctx, 350*time.Millisecond) {
				return
			}
		}
	}
}

func (b *balePayments) processUpdates(ctx context.Context, updates []payment.BaleUpdate, offset int64, processed map[int64]bool) (int64, bool) {
	// A batch can include unrelated chat messages. Handle requests concurrently
	// so their API round trips do not consume the pre-checkout deadline.
	var work sync.WaitGroup
	failures := make([]error, len(updates))
	for i, update := range updates {
		if update.ID < offset || update.ID == math.MaxInt64 || processed[update.ID] {
			continue
		}
		work.Add(1)
		go func() {
			defer work.Done()
			switch {
			case update.PreCheckout != nil:
				b.preCheckout(ctx, *update.PreCheckout)
			case update.Message != nil:
				messageCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
				defer cancel()
				failures[i] = b.message(messageCtx, *update.Message)
			}
		}()
	}
	work.Wait()
	for i, update := range updates {
		if update.ID >= offset && update.ID < math.MaxInt64 && failures[i] == nil {
			processed[update.ID] = true
		}
	}
	for i, update := range updates {
		if update.ID < offset || update.ID == math.MaxInt64 {
			continue
		}
		if failures[i] != nil {
			slog.Warn("Bale payment update deferred", "update_id", update.ID)
			return offset, true
		}
		offset = update.ID + 1
		delete(processed, update.ID)
	}
	return offset, false
}

func waitForBale(ctx context.Context, duration time.Duration) bool {
	timer := time.NewTimer(duration)
	defer timer.Stop()
	select {
	case <-ctx.Done():
		return false
	case <-timer.C:
		return true
	}
}

func (b *balePayments) message(ctx context.Context, msg payment.BaleMessage) error {
	if msg.SuccessfulPayment != nil {
		event := *msg.SuccessfulPayment
		if !validBalePaymentToken(event.Payload) || event.ChargeID == "" {
			return nil
		}
		tx, err := b.orders.GetPaymentTransaction(ctx, event.Payload)
		if err != nil || !validBaleAmount(event.BaleInvoiceEvent, tx) {
			return err
		}
		return b.orders.QueueBaleSettlement(ctx, tx.ID, event.ChargeID)
	}
	command, token, ok := strings.Cut(msg.Text, " ")
	if msg.Chat.Type != "private" || !ok || command != "/start" || !validBalePaymentToken(token) {
		return nil
	}
	tx, err := b.orders.GetPaymentTransaction(ctx, token)
	if err != nil {
		slog.Warn("Bale payment invoice could not load its order")
		return nil
	}
	if tx != nil && tx.Status == "pending" {
		open, err := b.orders.OrderPaymentOpen(ctx, tx.OrderID)
		if err != nil && !errors.Is(err, repository.ErrPaymentAttemptClosed) {
			slog.Warn("Bale payment invoice could not check its order")
			return nil
		}
		if amount, valid := payment.BaleAmount(tx.Amount); open && valid {
			if err := b.gateway.SendInvoice(ctx, msg.Chat.ID, tx.OrderNumber, token, amount); err != nil {
				slog.Warn("Bale payment invoice could not be sent")
			}
			return nil
		}
	}
	_ = b.gateway.SendMessage(ctx, msg.Chat.ID, "این صورتحساب قابل پرداخت نیست. وضعیت سفارش را در فروشنده‌شو بررسی کنید.")
	return nil
}

func validBalePaymentToken(token string) bool {
	return strings.HasPrefix(token, payment.BaleTokenPrefix) && len(token) == len(payment.BaleTokenPrefix)+36
}

func validBaleAmount(event payment.BaleInvoiceEvent, tx *repository.PaymentTransaction) bool {
	if tx == nil || event.Currency != "IRR" {
		return false
	}
	amount, valid := payment.BaleAmount(tx.Amount)
	return valid && event.Amount == amount
}

func (b *balePayments) preCheckout(ctx context.Context, event payment.BalePreCheckout) {
	if event.ID == "" {
		return
	}
	validation, cancel := context.WithTimeout(ctx, 3500*time.Millisecond)
	approved := b.allowCharge(validation, event)
	cancel()
	answer, cancel := context.WithTimeout(ctx, 3*time.Second)
	defer cancel()
	if err := b.gateway.AnswerPreCheckout(answer, event.ID, approved); err != nil && ctx.Err() == nil {
		slog.Warn("Bale pre-checkout answer failed")
	}
}

func (b *balePayments) allowCharge(ctx context.Context, event payment.BalePreCheckout) bool {
	if !validBalePaymentToken(event.Payload) || event.From.ID <= 0 {
		return false
	}
	tx, err := b.orders.GetPaymentTransaction(ctx, event.Payload)
	if err != nil || !validBaleAmount(event.BaleInvoiceEvent, tx) || tx.Status != "pending" {
		return false
	}
	open, err := b.orders.OrderPaymentOpen(ctx, tx.OrderID)
	if err != nil || !open {
		return false
	}
	order, err := b.orders.GetOrderByID(ctx, tx.OrderID)
	if err != nil || order == nil {
		return false
	}
	held, err := b.inventoryHeld(ctx, order.ID, paymentInventoryQuantities(order))
	if err != nil || !held {
		return false
	}

	previous, err := b.orders.GetBaleCheckout(ctx, tx.ID)
	if err != nil {
		return false
	}
	checkout := repository.BaleCheckout{ChargeID: event.ID, PayerID: event.From.ID}
	if previous == checkout {
		return true
	}
	if previous.ChargeID != "" {
		prior, err := b.gateway.Inquire(ctx, previous.ChargeID)
		if err != nil || prior.ID != previous.ChargeID || prior.UserID != previous.PayerID ||
			prior.Amount != event.Amount || (prior.Status != "failed" && prior.Status != "rejected") {
			return false
		}
	}
	allowed, err := b.orders.ClaimBaleCheckout(ctx, *tx, previous.ChargeID, checkout)
	return err == nil && allowed
}

func (b *balePayments) reconcile(ctx context.Context) {
	for ctx.Err() == nil {
		attempt, cancel := context.WithTimeout(ctx, 12*time.Second)
		work, err := b.orders.NextBaleSettlement(attempt)
		if err == nil && work != nil {
			err = b.settle(attempt, *work)
			if err == nil {
				err = b.orders.CompleteBaleSettlement(attempt, *work)
			}
		}
		cancel()
		if err != nil && ctx.Err() == nil {
			slog.Warn("Bale payment settlement deferred")
		}
		if work == nil && !waitForBale(ctx, time.Second) {
			return
		}
	}
}

func (b *balePayments) settle(ctx context.Context, settlement repository.BaleSettlement) error {
	tx, err := b.orders.GetPaymentTransaction(ctx, settlement.Token)
	if err != nil {
		return err
	}
	if tx == nil {
		return sql.ErrNoRows
	}
	if tx.Status == "paid" || tx.Status == "refunded" {
		return nil
	}

	proof, err := b.gateway.Inquire(ctx, settlement.ChargeID)
	if err != nil {
		return err
	}
	amount, valid := payment.BaleAmount(tx.Amount)
	if !valid || proof.ID != settlement.ChargeID || proof.UserID != settlement.PayerID || proof.Amount != amount || proof.Status != "paid" {
		return payment.ErrVerificationFailed
	}
	funding := "gateway"
	if b.gateway.TestMode() {
		funding = "simulated"
	}
	verification, err := b.orders.BeginPaymentVerification(ctx, tx.GatewayToken, funding)
	if err != nil {
		return err
	}
	result := payment.VerificationResult{
		Success: true, RRN: payment.BaleReceiptReference(proof.ID), VerifiedAmount: tx.Amount, VerifiedAt: time.Now(),
	}
	if err := b.orders.RecordPaymentVerification(ctx, verification, result); err != nil {
		return err
	}
	order, err := b.orders.GetOrderByID(ctx, tx.OrderID)
	if err != nil || order == nil {
		return err
	}
	quantities := paymentInventoryQuantities(order)
	held, err := b.inventoryHeld(ctx, order.ID, quantities)
	if err != nil {
		return err
	}
	if !held {
		cancelled, err := b.orders.RejectVerifiedPaymentAdmission(ctx, tx.GatewayToken)
		if err != nil && !errors.Is(err, repository.ErrCapturePendingManualResolution) {
			return err
		}
		if cancelled || err != nil {
			if cancelled {
				b.releaseInventory(ctx, order.ID, quantities)
			}
			return nil
		}
	}
	_, err = b.orders.MarkPaymentPaid(ctx, tx.GatewayToken, result.RRN, "")
	switch {
	case err == nil, errors.Is(err, repository.ErrPaymentExpired):
		b.releaseInventory(ctx, order.ID, quantities)
		return nil
	case errors.Is(err, repository.ErrCapturePendingManualResolution):
		return nil
	default:
		return err
	}
}

func (b *balePayments) inventoryHeld(ctx context.Context, orderID string, quantities map[repository.InventoryHoldRef]int) (bool, error) {
	for ref, quantity := range quantities {
		held, err := b.redis.HasInventoryHold(ctx, orderID, ref.ProductID, ref.VariantID, quantity)
		if !held || err != nil {
			return false, err
		}
	}
	return len(quantities) > 0, nil
}

func (b *balePayments) releaseInventory(ctx context.Context, orderID string, quantities map[repository.InventoryHoldRef]int) {
	refs := make([]repository.InventoryHoldRef, 0, len(quantities))
	for ref := range quantities {
		refs = append(refs, ref)
	}
	_ = b.redis.ReleaseOrderInventory(ctx, orderID, refs...)
}

func paymentInventoryQuantities(order *domain.Order) map[repository.InventoryHoldRef]int {
	quantities := make(map[repository.InventoryHoldRef]int)
	for _, item := range order.Items {
		ref := repository.InventoryHoldRef{ProductID: item.ProductID}
		if item.VariantID != nil {
			ref.VariantID = *item.VariantID
		}
		quantities[ref] += item.Quantity
	}
	return quantities
}
