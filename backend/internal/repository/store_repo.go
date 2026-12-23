package repository

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"github.com/drup/platform/internal/pricing"
	"strings"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/domain"
	"github.com/google/uuid"
	"github.com/lib/pq"
	"time"
)

// StoreRepository handles queries for dropshipper stores and settings
type StoreRepository struct {
	db *sql.DB
}

func NewStoreRepository(db *sql.DB) *StoreRepository {
	return &StoreRepository{db: db}
}

func (r *StoreRepository) SaveWidgetConfig(ctx context.Context, storeID string, config []byte) error {
	_, err := r.db.ExecContext(ctx, `UPDATE stores SET seller_deals_widget_config = $1, updated_at = NOW() WHERE id = $2`, string(config), storeID)
	return err
}

func (r *StoreRepository) WidgetProductsExist(ctx context.Context, ids []string) (bool, error) {
	var count int
	err := r.db.QueryRowContext(ctx, `SELECT count(*) FROM products WHERE id = ANY($1)`, pq.Array(ids)).Scan(&count)
	return count == len(ids), err
}

// LookupStoreAddress returns the stable ID and current slug for a public address.
func (r *StoreRepository) LookupStoreAddress(ctx context.Context, address string) (id, slug string, err error) {
	err = r.db.QueryRowContext(ctx, `
		SELECT s.id, s.slug
		FROM store_addresses a JOIN stores s ON s.id = a.store_id
		WHERE a.slug = lower($1)`, address).Scan(&id, &slug)
	var pgErr *pq.Error
	if errors.Is(err, sql.ErrNoRows) || errors.As(err, &pgErr) && pgErr.Code == "42P01" {
		// Older schemas and isolated legacy fixtures only know current addresses.
		err = r.db.QueryRowContext(ctx, `SELECT id, slug FROM stores WHERE lower(slug) = lower($1)`, address).Scan(&id, &slug)
	}
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", nil
	}
	return id, slug, err
}

// GetStoreBySlug returns a store for its current or previous public address.
func (r *StoreRepository) GetStoreBySlug(ctx context.Context, slug string) (*domain.Store, error) {
	query := `
		SELECT id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
		       custom_store_margin_override, is_margin_locked_by_admin, active_plan_id,
		       COALESCE(referral_code, ''), referrer_seller_id, signed_contract_version,
		       COALESCE(custom_domain, ''), total_sales, COALESCE(seller_deals_widget_config, 'null'::jsonb),
		       COALESCE(template_id, ''), COALESCE(template_config, '{}'::jsonb), COALESCE(logo, '')
		FROM stores
	`
	var s domain.Store
	scan := func(row *sql.Row) error {
		return row.Scan(
			&s.ID, &s.Name, &s.Slug, &s.OwnerType, &s.OwnerName, &s.OwnerUserID, &s.ProfitMarginPercent,
			&s.CustomStoreMarginOverride, &s.IsMarginLockedByAdmin, &s.ActivePlanID,
			&s.ReferralCode, &s.ReferrerSellerID, &s.SignedContractVersion,
			&s.CustomDomain, &s.TotalSales, &s.SellerDealsWidgetConfig,
			&s.TemplateID, &s.TemplateConfig, &s.Logo,
		)
	}
	err := scan(r.db.QueryRowContext(ctx, query+` WHERE lower(slug) = lower($1)`, slug))
	if errors.Is(err, sql.ErrNoRows) {
		id, _, lookupErr := r.LookupStoreAddress(ctx, slug)
		if lookupErr != nil || id == "" {
			return nil, lookupErr
		}
		err = scan(r.db.QueryRowContext(ctx, query+` WHERE id = $1`, id))
	}
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("failed to query store: %w", err)
	}

	// Load product overrides for this store
	pRows, err := r.db.QueryContext(ctx, `SELECT product_id, override_value, mode FROM store_product_overrides WHERE store_id = $1`, s.ID)
	if err == nil {
		s.ProductPriceOverrides = make(map[string]float64)
		s.ProductPriceOverrideModes = make(map[string]string)
		for pRows.Next() {
			var pid, mode string
			var val float64
			if err := pRows.Scan(&pid, &val, &mode); err == nil {
				s.ProductPriceOverrides[pid] = val
				s.ProductPriceOverrideModes[pid] = mode
			}
		}
		pRows.Close()
	}

	// Load niche overrides for this store
	nRows, err := r.db.QueryContext(ctx, `SELECT niche_id, override_value, mode FROM store_niche_overrides WHERE store_id = $1`, s.ID)
	if err == nil {
		s.NichePriceOverrides = make(map[string]float64)
		s.NichePriceOverrideModes = make(map[string]string)
		for nRows.Next() {
			var nid, mode string
			var val float64
			if err := nRows.Scan(&nid, &val, &mode); err == nil {
				s.NichePriceOverrides[nid] = val
				s.NichePriceOverrideModes[nid] = mode
			}
		}
		nRows.Close()
	}

	if err := r.loadPanelConfig(ctx, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

// GetPlatformSettings returns runtime platform governance settings
func (r *StoreRepository) GetPlatformSettings(ctx context.Context) (*domain.PlatformSettings, error) {
	query := `
		SELECT base_fee_f, min_profit_margin, max_profit_margin, default_margin,
		       attribution_model, cookie_days, delivery_hold_period_days, delivery_followup_trigger_days,
		       referral_commission_percent, referral_is_enabled, referral_subject_to_delivery_lock,
		       seller_contract_version, supplier_contract_version, supplier_return_postal_charge
		FROM platform_settings
		WHERE id = 1
	`
	row := r.db.QueryRowContext(ctx, query)

	var p domain.PlatformSettings
	if err := row.Scan(
		&p.BaseFeeF, &p.MinProfitMargin, &p.MaxProfitMargin, &p.DefaultMargin,
		&p.AttributionModel, &p.CookieDays, &p.DeliveryHoldPeriodDays, &p.DeliveryFollowupTriggerDays,
		&p.ReferralCommissionPercent, &p.ReferralIsEnabled, &p.ReferralSubjectToDeliveryLock,
		&p.SellerContractVersion, &p.SupplierContractVersion, &p.SupplierReturnPostalCharge,
	); err != nil {
		return nil, fmt.Errorf("failed to query platform settings: %w", err)
	}

	return &p, nil
}

// GetAllStores returns all active stores
func (r *StoreRepository) GetAllStores(ctx context.Context) ([]domain.Store, error) {
	query := `
		SELECT id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
		       custom_store_margin_override, is_margin_locked_by_admin, active_plan_id,
		       COALESCE(referral_code, ''), referrer_seller_id, signed_contract_version,
		       COALESCE(custom_domain, ''), total_sales, COALESCE(seller_deals_widget_config, 'null'::jsonb),
		       COALESCE(template_id, ''), COALESCE(template_config, '{}'::jsonb), COALESCE(logo, '')
		FROM stores
		ORDER BY total_sales DESC
	`
	rows, err := r.db.QueryContext(ctx, query)
	if err != nil {
		return nil, fmt.Errorf("failed to query all stores: %w", err)
	}
	defer rows.Close()

	var stores []domain.Store
	for rows.Next() {
		var s domain.Store
		if err := rows.Scan(
			&s.ID, &s.Name, &s.Slug, &s.OwnerType, &s.OwnerName, &s.OwnerUserID, &s.ProfitMarginPercent,
			&s.CustomStoreMarginOverride, &s.IsMarginLockedByAdmin, &s.ActivePlanID,
			&s.ReferralCode, &s.ReferrerSellerID, &s.SignedContractVersion,
			&s.CustomDomain, &s.TotalSales, &s.SellerDealsWidgetConfig,
			&s.TemplateID, &s.TemplateConfig, &s.Logo,
		); err != nil {
			return nil, err
		}
		stores = append(stores, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for i := range stores {
		if err := r.loadPanelConfig(ctx, &stores[i]); err != nil {
			return nil, err
		}
	}
	if stores == nil {
		stores = []domain.Store{}
	}
	return stores, nil
}

// GetStoresByOwner returns only storefronts owned by one seller account.
func (r *StoreRepository) GetStoresByOwner(ctx context.Context, ownerUserID string) ([]domain.Store, error) {
	query := `
		SELECT id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
		       custom_store_margin_override, is_margin_locked_by_admin, active_plan_id,
		       COALESCE(referral_code, ''), referrer_seller_id, signed_contract_version,
		       COALESCE(custom_domain, ''), total_sales, COALESCE(seller_deals_widget_config, 'null'::jsonb)
		FROM stores
		WHERE owner_user_id = $1
		ORDER BY created_at ASC
	`
	rows, err := r.db.QueryContext(ctx, query, ownerUserID)
	if err != nil {
		return nil, fmt.Errorf("failed to query owned stores: %w", err)
	}
	defer rows.Close()

	var stores []domain.Store
	for rows.Next() {
		var s domain.Store
		if err := rows.Scan(
			&s.ID, &s.Name, &s.Slug, &s.OwnerType, &s.OwnerName, &s.OwnerUserID, &s.ProfitMarginPercent,
			&s.CustomStoreMarginOverride, &s.IsMarginLockedByAdmin, &s.ActivePlanID,
			&s.ReferralCode, &s.ReferrerSellerID, &s.SignedContractVersion,
			&s.CustomDomain, &s.TotalSales, &s.SellerDealsWidgetConfig,
		); err != nil {
			return nil, err
		}
		stores = append(stores, s)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows.Close()
	for i := range stores {
		loaded, err := r.GetStoreBySlug(ctx, stores[i].Slug)
		if err != nil {
			return nil, err
		}
		stores[i] = *loaded
	}
	if stores == nil {
		stores = []domain.Store{}
	}
	return stores, rows.Err()
}

// CreateStore inserts a new dropshipper store
func (r *StoreRepository) CreateStore(ctx context.Context, s domain.Store) error {
	query := `
		INSERT INTO stores (
			id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
			active_plan_id, referral_code, referrer_seller_id, signed_contract_version
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	`
	_, err := r.db.ExecContext(ctx, query,
		s.ID, s.Name, s.Slug, s.OwnerType, s.OwnerName, s.OwnerUserID, s.ProfitMarginPercent,
		s.ActivePlanID, s.ReferralCode, s.ReferrerSellerID, s.SignedContractVersion,
	)
	return err
}

// SetStoreProductOverride sets or updates a specific product override
func (r *StoreRepository) SetStoreProductOverride(ctx context.Context, storeID, productID string, value float64, mode string) error {
	if mode != "percent" {
		return pricing.ErrInvalidMoney
	}
	if _, err := pricing.ParsePercent(value); err != nil {
		return err
	}
	query := `
		INSERT INTO store_product_overrides (store_id, product_id, override_value, mode)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (store_id, product_id)
		DO UPDATE SET override_value = EXCLUDED.override_value, mode = EXCLUDED.mode
	`
	_, err := r.db.ExecContext(ctx, query, storeID, productID, value, mode)
	return err
}

// SetStoreNicheOverride sets or updates a specific niche override
func (r *StoreRepository) SetStoreNicheOverride(ctx context.Context, storeID, nicheID string, value float64, mode string) error {
	if mode != "percent" {
		return pricing.ErrInvalidMoney
	}
	if _, err := pricing.ParsePercent(value); err != nil {
		return err
	}
	query := `
		INSERT INTO store_niche_overrides (store_id, niche_id, override_value, mode)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (store_id, niche_id)
		DO UPDATE SET override_value = EXCLUDED.override_value, mode = EXCLUDED.mode
	`
	_, err := r.db.ExecContext(ctx, query, storeID, nicheID, value, mode)
	return err
}

// SetStoreMargin updates the store's default margin
func (r *StoreRepository) SetStoreMargin(ctx context.Context, storeID string, margin float64) error {
	if _, err := pricing.ParsePercent(margin); err != nil {
		return err
	}
	query := `UPDATE stores SET custom_store_margin_override = $1, profit_margin_percent = $1 WHERE id = $2`
	_, err := r.db.ExecContext(ctx, query, margin, storeID)
	return err
}

// ReferralBonusAmount represents the fixed onboarding referral reward (100,000 Toman)
const ReferralBonusAmount int64 = 100000

// ReferredStoreView represents a direct referral with bonus & activation lifecycle status
type ReferredStoreView struct {
	ID               string `json:"id"`
	Name             string `json:"name"`
	Slug             string `json:"slug"`
	OwnerName        string `json:"ownerName"`
	TotalSales       int64  `json:"totalSales"`
	IsActivated      bool   `json:"isActivated"`
	BonusStatus      string `json:"bonusStatus"` // "locked", "released", "none"
	BonusAmount      int64  `json:"bonusAmount"`
	EarnedCommission int64  `json:"earnedCommission"` // Real released 2% referral commission from orders
	TotalPlatformFee int64  `json:"totalPlatformFee"` // Real platform fee (F) generated by this subordinate
}

// GetStoreByReferralCode finds a store by its unique referral code
func (r *StoreRepository) GetStoreByReferralCode(ctx context.Context, code string) (*domain.Store, error) {
	trimmed := strings.TrimSpace(code)
	if trimmed == "" {
		return nil, nil
	}
	query := `
		SELECT id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
		       custom_store_margin_override, is_margin_locked_by_admin, active_plan_id,
		       COALESCE(referral_code, ''), referrer_seller_id, signed_contract_version,
		       COALESCE(custom_domain, ''), total_sales, COALESCE(seller_deals_widget_config, 'null'::jsonb)
		FROM stores
		WHERE UPPER(referral_code) = UPPER($1)
		LIMIT 1
	`
	var s domain.Store
	err := r.db.QueryRowContext(ctx, query, trimmed).Scan(
		&s.ID, &s.Name, &s.Slug, &s.OwnerType, &s.OwnerName, &s.OwnerUserID, &s.ProfitMarginPercent,
		&s.CustomStoreMarginOverride, &s.IsMarginLockedByAdmin, &s.ActivePlanID,
		&s.ReferralCode, &s.ReferrerSellerID, &s.SignedContractVersion,
		&s.CustomDomain, &s.TotalSales, &s.SellerDealsWidgetConfig,
	)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &s, nil
}

// ErrStorePlanLimit indicates that the owner cannot add another store.
var ErrStorePlanLimit = errors.New("Store limit reached for your plan")
var ErrSellerContractVersionChanged = errors.New("seller contract version changed")
var ErrContractUnavailable = errors.New("reviewed contract unavailable")

// Keep the active version fixed until the transaction records acceptance.
func requireCurrentSellerContract(ctx context.Context, tx *sql.Tx, version int) error {
	var currentVersion int
	var text, digest string
	err := tx.QueryRowContext(ctx, `
		SELECT seller_contract_version, seller_contract_text, COALESCE(seller_contract_approval_digest, '')
		FROM platform_settings WHERE id = 1 FOR SHARE
	`).Scan(&currentVersion, &text, &digest)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && !contentpolicy.ApprovedPartnerContract("seller", currentVersion, text, digest)) {
		return ErrContractUnavailable
	}
	if err != nil {
		return fmt.Errorf("read seller contract: %w", err)
	}
	if version != currentVersion {
		return ErrSellerContractVersionChanged
	}
	return nil
}

// RegisterStore enforces the registration quota and commits the store,
// seller capability and any locked referral bonus together.
func (r *StoreRepository) RegisterStore(ctx context.Context, s *domain.Store, referrerStoreID string) error {
	return r.createStoreWithBonus(ctx, s, referrerStoreID, true)
}

func (r *StoreRepository) CreateStoreWithBonus(ctx context.Context, s domain.Store, referrerStoreID string) error {
	return r.createStoreWithBonus(ctx, &s, referrerStoreID, false)
}

func (r *StoreRepository) createStoreWithBonus(ctx context.Context, s *domain.Store, referrerStoreID string, register bool) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	planID := s.ActivePlanID
	var expiry sql.NullTime
	if register {
		if err := requireCurrentSellerContract(ctx, tx, s.SignedContractVersion); err != nil {
			return err
		}
		planID, expiry, err = registrationPlan(ctx, tx, s.OwnerUserID)
		if err != nil {
			return err
		}
	}

	if referrerStoreID != "" {
		var set TransactionLockSet
		if err := LockAccountsTx(ctx, tx, &set, FinancialAccount{Type: "seller", ID: referrerStoreID}); err != nil {
			return err
		}
	}
	if err := insertStoreWithBonus(ctx, tx, s, referrerStoreID, planID, expiry); err != nil {
		return err
	}
	if register {
		result, err := tx.ExecContext(ctx, `
			INSERT INTO user_capabilities (user_id, capability, source_type, source_id)
			VALUES ($1, 'seller', 'store_ownership', $2)
			ON CONFLICT (user_id, capability) DO UPDATE SET status = user_capabilities.status
			WHERE user_capabilities.status = 'active'
		`, *s.OwnerUserID, s.ID)
		if err != nil {
			return fmt.Errorf("grant seller capability: %w", err)
		}
		rows, err := result.RowsAffected()
		if err != nil {
			return err
		}
		if rows == 0 {
			return ErrStoreForbidden
		}
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	s.ActivePlanID = planID
	if expiry.Valid {
		s.PlanExpiresAt = &expiry.Time
	}
	return nil
}

func registrationPlan(ctx context.Context, tx *sql.Tx, ownerID *string) (string, sql.NullTime, error) {
	var expiry sql.NullTime
	if ownerID == nil {
		return "", expiry, ErrStoreForbidden
	}
	if err := lockSellerProfile(ctx, tx, *ownerID); err != nil {
		return "", expiry, err
	}
	p, err := readSellerProfile(ctx, tx, *ownerID)
	if err != nil {
		return "", expiry, err
	}
	if p.Expired || p.StoreCount >= p.MaxStores {
		return "", expiry, ErrStorePlanLimit
	}
	if p.ExpiresAt != nil {
		expiry = sql.NullTime{Time: *p.ExpiresAt, Valid: true}
	}
	if !p.Legacy {
		if _, err = tx.ExecContext(ctx, `INSERT INTO seller_profiles(owner_user_id) VALUES($1) ON CONFLICT DO NOTHING`, *ownerID); err != nil {
			return "", expiry, err
		}
	}
	return p.PlanID, expiry, nil
}

func insertStoreWithBonus(ctx context.Context, tx *sql.Tx, s *domain.Store, referrerStoreID, planID string, expiry sql.NullTime) error {
	// The per-shop check constraint belongs to older releases. Their
	// compatibility projection must not grant an unearned VIP entitlement.
	if planID == "base" || planID == "bronze" || planID == "silver" || planID == "gold" || planID == "platinum" {
		planID = "trial"
	}
	queryStore := `
  INSERT INTO stores (
			id, name, slug, owner_type, owner_name, owner_user_id, profit_margin_percent,
			active_plan_id, referral_code, referrer_seller_id, signed_contract_version
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	`
	if _, err := tx.ExecContext(ctx, queryStore,
		s.ID, s.Name, s.Slug, s.OwnerType, s.OwnerName, s.OwnerUserID, s.ProfitMarginPercent,
		planID, s.ReferralCode, s.ReferrerSellerID, s.SignedContractVersion,
	); err != nil {
		return err
	}
	if expiry.Valid {
		if _, err := tx.ExecContext(ctx, `UPDATE stores SET plan_expires_at=$2 WHERE id=$1`, s.ID, expiry); err != nil {
			return err
		}
	}

	if referrerStoreID != "" {
		bonusID := fmt.Sprintf("bon-%s", uuid.New().String())
		queryBonus := `
			INSERT INTO referral_bonuses (id, referrer_store_id, referred_store_id, amount, status, created_at)
			VALUES ($1, $2, $3, $4, 'locked', NOW())
			ON CONFLICT (referred_store_id) DO NOTHING
		`
		if _, err := tx.ExecContext(ctx, queryBonus, bonusID, referrerStoreID, s.ID, ReferralBonusAmount); err != nil {
			return err
		}
	}

	return nil
}

// ReferralBonusNotification represents an in-app notice when a subordinate bonus unlocks
type ReferralBonusNotification struct {
	ID                string     `json:"id"`
	ReferredStoreID   string     `json:"referredStoreId"`
	ReferredStoreName string     `json:"referredStoreName"`
	Amount            int64      `json:"amount"`
	ReleasedAt        *time.Time `json:"releasedAt"`
	Message           string     `json:"message"`
}

// GetReferralBonusNotifications returns all released bonuses for referrerStoreID
func (r *StoreRepository) GetReferralBonusNotifications(ctx context.Context, referrerStoreID string) ([]ReferralBonusNotification, error) {
	query := `
		SELECT b.id, b.referred_store_id, s.name, b.amount, b.released_at
		FROM referral_bonuses b
		JOIN stores s ON b.referred_store_id = s.id
		WHERE b.referrer_store_id = $1
		  AND b.status = 'released'
		ORDER BY b.released_at DESC
	`
	rows, err := r.db.QueryContext(ctx, query, referrerStoreID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []ReferralBonusNotification
	for rows.Next() {
		var n ReferralBonusNotification
		if err := rows.Scan(&n.ID, &n.ReferredStoreID, &n.ReferredStoreName, &n.Amount, &n.ReleasedAt); err != nil {
			return nil, err
		}
		n.Message = fmt.Sprintf("هدیه %d تومانی برای فروشگاه «%s» قابل برداشت شد", n.Amount, n.ReferredStoreName)
		list = append(list, n)
	}
	if list == nil {
		list = []ReferralBonusNotification{}
	}
	return list, nil
}
func (r *StoreRepository) GetReferredStoresWithStatus(ctx context.Context, storeID string) ([]ReferredStoreView, error) {
	query := `
		SELECT s.id, s.name, s.slug, s.owner_name, s.total_sales,
		       COALESCE(b.status, 'none') as bonus_status,
		       COALESCE(b.amount, 0) as bonus_amount,
		       EXISTS(
		           SELECT 1 FROM orders o
		           WHERE o.store_id = s.id AND o.status = 'delivered_confirmed'
		       ) as is_activated,
		       COALESCE((
		           SELECT SUM(referral_commission)
		           FROM orders o
		           WHERE o.store_id = s.id
		             AND o.referrer_seller_id = $1
		             AND o.referral_commission_released = TRUE
		             AND o.status != 'cancelled'
		       ), 0)
	       - COALESCE((
	           SELECT SUM(r.amount)
	           FROM referral_commission_reversals r
	           WHERE r.referrer_store_id = $1
	             AND EXISTS(SELECT 1 FROM orders o WHERE o.id = r.order_id AND o.referral_commission_released AND o.status != 'cancelled')
	       ), 0) as earned_commission,
		       COALESCE((
		           SELECT SUM(platform_profit)
		           FROM orders o
		           WHERE o.store_id = s.id
		             AND o.status != 'cancelled'
		       ), 0) as total_platform_fee
		FROM stores s
		LEFT JOIN referral_bonuses b ON b.referred_store_id = s.id AND b.referrer_store_id = $1
		WHERE s.referrer_seller_id = $1
		ORDER BY s.total_sales DESC, s.created_at DESC
	`
	rows, err := r.db.QueryContext(ctx, query, storeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var list []ReferredStoreView
	for rows.Next() {
		var v ReferredStoreView
		if err := rows.Scan(
			&v.ID, &v.Name, &v.Slug, &v.OwnerName, &v.TotalSales,
			&v.BonusStatus, &v.BonusAmount, &v.IsActivated,
			&v.EarnedCommission, &v.TotalPlatformFee,
		); err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	if list == nil {
		list = []ReferredStoreView{}
	}
	return list, nil
}

// RecordCustomerStoreLink attributes a buyer to a store at signup /
// first sighting (Fix83). Idempotent: re-recording the same
// (user, store) pair is a no-op and never overwrites first_seen_at.
func (r *StoreRepository) RecordCustomerStoreLink(ctx context.Context, userID, storeID string) error {
	_, err := r.db.ExecContext(ctx, `INSERT INTO customer_store_links (user_id, store_id) VALUES ($1, $2) ON CONFLICT (user_id, store_id) DO NOTHING`, userID, storeID)
	return err
}
