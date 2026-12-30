package repository

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"github.com/drup/platform/internal/customdomain"
	"github.com/drup/platform/internal/observability"
	"github.com/google/uuid"
	"os"
	"strings"
	"time"
)

// EDGE-01 step 3: mirror LRU evictions into the observability
// registry. The cache itself stays dependency-free (its OnEvict hook
// is the only wiring point); hits/misses are recorded at the
// AllowedDomain call site below, where the Load result is known.
func init() {
	customdomain.DefaultAllowCache.OnEvict = func() {
		observability.Default.RecordDomainAllowCacheEviction()
	}
}

// d refers to a particular shop/domain pair. Approval of a different
// domain on the same shop does not confer any rights on this domain.
const approvedDomainSQL = `COALESCE((SELECT p.status='approved' FROM pending_approvals p
 WHERE p.target_id=d.store_id AND p.entity_type='custom_domain' AND p.requested_data->>'value'=d.domain
 ORDER BY p.created_at DESC,p.id DESC LIMIT 1),FALSE)`

func StoreHasVerifiedDomain(ctx context.Context, q profileQuerier, id, domain string) (bool, error) {
	var ok bool
	err := q.QueryRowContext(ctx, `SELECT EXISTS(SELECT 1 FROM store_domains d JOIN stores s ON s.id=d.store_id
  WHERE d.store_id=$1 AND d.domain=$2 AND d.status='active' AND d.verified_at IS NOT NULL
   AND s.status='active' AND (`+approvedDomainSQL+`))`, id, domain).Scan(&ok)
	return ok, err
}

// Check DNS outside the approval transaction. A propagation delay must
// not roll back the administrator's decision. Owners can retry in the panel.
func (r *AdminRepository) ActivateApprovedDomain(ctx context.Context, id, edge string, resolver customdomain.Resolver) error {
	var owner, domain string
	err := r.db.QueryRowContext(ctx, `SELECT s.owner_user_id,d.domain FROM pending_approvals p
  JOIN store_domains d ON d.store_id=p.target_id AND d.domain=p.requested_data->>'value'
  JOIN stores s ON s.id=d.store_id WHERE p.id=$1 AND p.entity_type='custom_domain'
  AND p.status='approved' AND p.requested_by=s.owner_user_id::text AND d.status='pending_dns'`, id).Scan(&owner, &domain)
	if err != nil {
		return err
	}
	return NewStoreRepository(r.db).VerifyOwnedDomain(ctx, owner, domain, edge, resolver)
}

type StoreDomain struct {
	RequestID  string     `json:"requestId,omitempty"`
	Reason     string     `json:"rejectionReason,omitempty"`
	Domain     string     `json:"domain"`
	StoreID    string     `json:"storeId"`
	Token      string     `json:"verificationToken,omitempty"`
	Status     string     `json:"status"`
	Approved   bool       `json:"approved"`
	Rejected   bool       `json:"rejected,omitempty"`
	VerifiedAt *time.Time `json:"verifiedAt,omitempty"`
}

func (r *StoreRepository) GetOwnedDomains(ctx context.Context, userID string) ([]StoreDomain, error) {
	rows, e := r.db.QueryContext(ctx, `SELECT d.domain,d.store_id,d.verification_token,d.status,d.verified_at,
  COALESCE(a.status='approved',false),COALESCE(a.status='rejected',false),COALESCE(a.id,''),COALESCE(a.rejection_reason,'')
  FROM store_domains d JOIN stores s ON s.id=d.store_id
  LEFT JOIN LATERAL (SELECT id,status,rejection_reason FROM pending_approvals p WHERE p.target_id=d.store_id AND p.requested_by=s.owner_user_id::text
   AND p.entity_type='custom_domain' AND p.requested_data->>'value'=d.domain
   ORDER BY p.created_at DESC,p.id DESC LIMIT 1) a ON TRUE
  WHERE s.owner_user_id=$1 AND s.owner_type='dropshipper' ORDER BY d.verified_at DESC NULLS LAST,d.created_at DESC`, userID)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	out := []StoreDomain{}
	for rows.Next() {
		var d StoreDomain
		if e = rows.Scan(&d.Domain, &d.StoreID, &d.Token, &d.Status, &d.VerifiedAt, &d.Approved, &d.Rejected, &d.RequestID, &d.Reason); e != nil {
			return nil, e
		}
		out = append(out, d)
	}
	return out, rows.Err()
}
func (r *StoreRepository) RequestDomain(ctx context.Context, userID, slug, raw string) (*StoreDomain, error) {
	domain, e := customdomain.Normalize(raw)
	if e != nil {
		return nil, ErrStoreInput
	}
	for _, platformDomain := range strings.Split(os.Getenv("PLATFORM_DOMAINS"), ",") {
		if strings.EqualFold(domain, strings.TrimSpace(platformDomain)) {
			return nil, ErrStoreInput
		}
	}
	tx, e := r.db.BeginTx(ctx, nil)
	if e != nil {
		return nil, e
	}
	defer tx.Rollback()
	var id string
	if e = lockSellerProfile(ctx, tx, userID); e != nil {
		return nil, e
	}
	if e = tx.QueryRowContext(ctx, `SELECT id FROM stores WHERE slug=$1 AND owner_user_id=$2 AND owner_type='dropshipper' AND status='active' FOR UPDATE`, slug, userID).Scan(&id); e != nil {
		if errors.Is(e, sql.ErrNoRows) {
			return nil, ErrStoreForbidden
		}
		return nil, e
	}
	profile, e := readSellerProfile(ctx, tx, userID)
	if e != nil {
		return nil, e
	}
	if profile.Expired {
		return nil, ErrPlanExpired
	}
	// Lost create response: return only this owner's still-pending registration.
	var prior StoreDomain
	e = tx.QueryRowContext(ctx, `SELECT d.domain,d.store_id,d.verification_token,d.status,a.id
 FROM store_domains d JOIN LATERAL(SELECT id,status FROM pending_approvals p WHERE p.entity_type='custom_domain' AND p.target_id=d.store_id AND p.requested_by=$3 AND p.requested_data->>'value'=d.domain ORDER BY p.created_at DESC,p.id DESC LIMIT 1)a ON a.status='pending'
 WHERE d.domain=$1 AND d.store_id=$2 AND d.status='pending_dns' FOR UPDATE OF d`, domain, id, userID).Scan(&prior.Domain, &prior.StoreID, &prior.Token, &prior.Status, &prior.RequestID)
	if e == nil {
		return &prior, tx.Commit()
	}
	if !errors.Is(e, sql.ErrNoRows) {
		return nil, e
	}
	if profile.DomainCount >= profile.AllowedDomains {
		return nil, ErrPlanDomains
	}
	d := StoreDomain{Domain: domain, StoreID: id, Token: uuid.NewString(), Status: "pending_dns"}
	res, e := tx.ExecContext(ctx, `INSERT INTO store_domains(domain,store_id,verification_token) VALUES($1,$2,$3) ON CONFLICT(domain) DO UPDATE SET verification_token=EXCLUDED.verification_token,status='pending_dns',verified_at=NULL,created_at=NOW() WHERE store_domains.store_id=EXCLUDED.store_id AND store_domains.status='disabled'`, domain, id, d.Token)
	if e != nil {
		return nil, e
	}
	if n, _ := res.RowsAffected(); n != 1 {
		return nil, ErrStoreInput
	}
	data, _ := json.Marshal(map[string]string{"value": domain, "storeId": id})
	requestID := "req-" + uuid.NewString()
	d.RequestID = requestID
	if _, e = tx.ExecContext(ctx, `INSERT INTO pending_approvals(id,entity_type,target_id,title,requested_data,requested_by,status) VALUES($1,'custom_domain',$2,$3,$4,$5,'pending')`, requestID, id, "اتصال دامنه: "+domain, string(data), userID); e != nil {
		return nil, e
	}
	if e = notifyApprovalReviewersTx(ctx, tx, requestID); e != nil {
		return nil, e
	}
	if e = tx.Commit(); e != nil {
		return nil, e
	}
	// EDGE-01 step 4: the new pending row becomes the latest
	// custom_domain approval for the store, so the allow decision can
	// flip approved -> denied until it is re-approved. Invalidate
	// after the commit (never inside the tx: a rollback must not
	// evict a still-valid entry).
	customdomain.DefaultAllowCache.Invalidate(domain)
	return &d, nil
}
func (r *StoreRepository) VerifyOwnedDomain(ctx context.Context, userID, domain, edge string, resolver customdomain.Resolver) error {
	domains, e := r.GetOwnedDomains(ctx, userID)
	if e != nil {
		return e
	}
	var selected *StoreDomain
	for _, d := range domains {
		if d.Domain == domain && d.Status != "disabled" {
			copy := d
			selected = &copy
		}
	}
	if selected == nil {
		return ErrStoreForbidden
	}
	if !selected.Approved {
		return ErrStoreInput
	}
	if e = customdomain.Verify(ctx, resolver, domain, selected.Token, edge); e != nil {
		return e
	}
	res, e := r.db.ExecContext(ctx, `UPDATE store_domains d SET status='active',verified_at=NOW() FROM stores s WHERE d.domain=$1 AND s.id=d.store_id AND s.owner_user_id=$2 AND s.status='active' AND d.verification_token=$3 AND d.status<>'disabled' AND (`+approvedDomainSQL+`)`, domain, userID, selected.Token)
	if e != nil {
		return e
	}
	n, _ := res.RowsAffected()
	if n != 1 {
		return ErrStoreForbidden
	}
	// EDGE-01 step 4: pending_dns -> active can flip the allow
	// decision denied -> allowed.
	customdomain.DefaultAllowCache.Invalidate(domain)
	return nil
}
func (r *StoreRepository) DisableOwnedDomain(ctx context.Context, userID, domain string) error {
	res, e := r.db.ExecContext(ctx, `WITH disabled AS (UPDATE store_domains d SET status='disabled',verified_at=NULL,verification_token=$3 FROM stores s WHERE d.domain=$1 AND s.id=d.store_id AND s.owner_user_id=$2 RETURNING d.store_id,d.domain), clear_seal AS (UPDATE store_trust t SET enamad_status='none',enamad_id='',enamad_code='',enamad_domain='',revision=revision+1,updated_at=now() FROM disabled x WHERE t.store_id=x.store_id AND t.enamad_domain=x.domain) SELECT * FROM disabled`, domain, userID, uuid.NewString())
	if e != nil {
		return e
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		return ErrStoreForbidden
	}
	// EDGE-01 step 4: active -> disabled revokes the domain; the
	// next allow check must see it (revocation is normally
	// immediate; the 60s allow TTL is only the backstop).
	customdomain.DefaultAllowCache.Invalidate(domain)
	return nil
}
func (r *StoreRepository) AllowedDomain(ctx context.Context, domain string) (string, error) {
	// EDGE-01 step 3: the allow decision is served from the bounded
	// hostname cache (customdomain.DefaultAllowCache) whenever
	// possible. The cache is the single funnel for both callers
	// (handleDomainPermission and handleDomainStore), so the second
	// caller reuses the first caller's entry instead of re-querying.
	// Load's singleflight coalesces concurrent misses for the same
	// domain into one DB query. A load error is NOT cached (a
	// transient DB failure must never poison the cache); sql.ErrNoRows
	// (unknown/revoked domain) IS cached as a deny with the short TTL.
	// RecordDomainAllowDBQuery fires only inside the loader, so it
	// still counts exactly the DB queries the allow path runs.
	dec, err, hit := customdomain.DefaultAllowCache.Load(domain, func() (customdomain.AllowDecision, error) {
		observability.Default.RecordDomainAllowDBQuery()
		var slug string
		e := r.db.QueryRowContext(ctx, `SELECT s.slug FROM store_domains d JOIN stores s ON s.id=d.store_id WHERE d.domain=$1 AND d.status='active' AND d.verified_at IS NOT NULL AND s.status='active' AND COALESCE((SELECT p.status='approved' FROM pending_approvals p WHERE p.target_id=s.id AND p.entity_type='custom_domain' AND p.requested_data->>'value'=d.domain ORDER BY p.created_at DESC,p.id DESC LIMIT 1),FALSE)`, domain).Scan(&slug)
		if e != nil {
			if errors.Is(e, sql.ErrNoRows) {
				return customdomain.AllowDecision{Allowed: false}, nil
			}
			return customdomain.AllowDecision{}, e
		}
		return customdomain.AllowDecision{Allowed: true, Slug: slug}, nil
	})
	if hit {
		observability.Default.RecordDomainAllowCacheHit()
	} else {
		observability.Default.RecordDomainAllowCacheMiss()
	}
	if err != nil {
		return "", err
	}
	if !dec.Allowed {
		return "", sql.ErrNoRows
	}
	return dec.Slug, nil
}
