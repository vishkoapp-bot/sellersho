package main

import (
	"context"
	"database/sql"
	"errors"
	"net"
	"net/http"
	"regexp"
	"strings"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/customdomain"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

type trustState struct {
	PlatformVerified bool   `json:"platformVerified"`
	Status           string `json:"status"`
	Domain           string `json:"domain"`
	EnamadID         string `json:"enamadId"`
	Code             string `json:"code"`
	Revision         int64  `json:"revision"`
}
type trustAction struct {
	Action   string `json:"action"`
	Revision *int64 `json:"revision"`
	Domain   string `json:"domain"`
	EnamadID string `json:"enamadId"`
	Code     string `json:"code"`
}

var validSealID = regexp.MustCompile(`^[1-9][0-9]{0,11}$`)
var validSealCode = regexp.MustCompile(`^[a-zA-Z0-9_-]{8,128}$`)

func (s *trustState) clear() {
	s.Status = "none"
	s.EnamadID = ""
	s.Code = ""
	s.Domain = ""
}

func (s *trustState) change(input trustAction, role string) bool {
	switch input.Action {
	case "submit":
		normalized, err := customdomain.Normalize(input.Domain)
		if role != "seller" || err != nil || normalized != input.Domain || !validSealID.MatchString(input.EnamadID) || !validSealCode.MatchString(input.Code) {
			return false
		}
		s.EnamadID = input.EnamadID
		s.Code = input.Code
		s.Status = "pending"
		s.Domain = normalized
	case "remove":
		if role != "seller" {
			return false
		}
		s.clear()
	case "verify", "unverify":
		if role != "admin" {
			return false
		}
		s.PlatformVerified = input.Action == "verify"
	case "approve":
		if role != "admin" || s.Status != "pending" {
			return false
		}
		s.Status = "approved"
	case "reject":
		if role != "admin" || (s.Status != "approved" && s.Status != "pending") {
			return false
		}
		s.Status = "rejected"
	default:
		return false
	}
	return true
}

type trustReader interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
}

func loadTrust(ctx context.Context, q trustReader, id, role, user string) (trustState, error) {
	var s trustState
	// The public query is restricted to live shops, with no pending or
	// rejected seal fields returned in the response.
	err := q.QueryRowContext(ctx, `
  SELECT COALESCE(t.platform_verified,false),COALESCE(t.enamad_status,'none'),COALESCE(t.enamad_domain,''),
   COALESCE(t.enamad_id,''),COALESCE(t.enamad_code,''),COALESCE(t.revision,0)
  FROM stores s LEFT JOIN store_trust t ON t.store_id=s.id
  WHERE s.id=$1 AND s.owner_type='dropshipper'
    AND ($2<>'seller' OR s.owner_user_id::text=$3) AND ($2<>'public' OR s.status='active')`, id, role, user).
		Scan(&s.PlatformVerified, &s.Status, &s.Domain, &s.EnamadID, &s.Code, &s.Revision)
	return s, err
}

func storeTrustHandler(db *sql.DB, role string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && (r.Method != http.MethodPut || role == "public") {
			writeMethodNotAllowed(w)
			return
		}
		if t01DBNil(w, db) {
			return
		}
		ctx := r.Context()
		id := strings.TrimSpace(r.URL.Query().Get("storeId"))
		if id == "" || len(id) > 100 {
			w.WriteHeader(400)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		var user string
		if role != "public" {
			claims, ok := ctx.Value(userClaimsKey).(*auth.UserClaims)
			if !ok || claims == nil || !claims.HasCapability(role) {
				w.WriteHeader(403)
				return
			}
			user = claims.UserID
		}
		if r.Method == http.MethodGet {
			s, err := loadTrust(ctx, db, id, role, user)
			if errors.Is(err, sql.ErrNoRows) {
				w.WriteHeader(404)
				return
			}
			if err != nil {
				writeInternalError(w, err)
				return
			}
			if role == "public" {
				host := r.Host
				if h, _, e := net.SplitHostPort(host); e == nil {
					host = h
				}
				s.Revision = 0
				if s.Status != "approved" || s.Domain == "" || !strings.EqualFold(host, s.Domain) {
					s.clear()
				} else {
					ok, err := repository.StoreHasVerifiedDomain(ctx, db, id, s.Domain)
					if err != nil {
						writeInternalError(w, err)
						return
					}
					if !ok {
						s.clear()
					}
				}
			}
			t01WriteJSON(w, http.StatusOK, s)
			return
		}
		var input trustAction
		if decodeMoneyJSON(http.MaxBytesReader(w, r.Body, 2048), &input) != nil || input.Revision == nil {
			t01WriteJSON(w, 400, map[string]string{"error": "اطلاعات نماد کامل نیست."})
			return
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer tx.Rollback()
		var owner string
		if err = tx.QueryRowContext(ctx, `SELECT COALESCE(owner_user_id::text,'') FROM stores WHERE id=$1 AND owner_type='dropshipper' FOR UPDATE`, id).Scan(&owner); err != nil {
			if errors.Is(err, sql.ErrNoRows) {
				w.WriteHeader(404)
			} else {
				writeInternalError(w, err)
			}
			return
		}
		if (role == "seller" && owner != user) || (role == "admin" && owner == user && (input.Action == "approve" || input.Action == "verify")) {
			t01WriteJSON(w, 403, map[string]string{"error": "این عملیات برای حساب فعلی مجاز نیست."})
			return
		}
		s, err := loadTrust(ctx, tx, id, role, user)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		changed := func() {
			t01WriteJSON(w, 409, map[string]string{"error": "وضعیت نماد تغییر کرده است. اطلاعات را دوباره دریافت کنید."})
		}
		if s.Revision != *input.Revision {
			changed()
			return
		}
		if !s.change(input, role) {
			t01WriteJSON(w, 400, map[string]string{"error": "عملیات یا کد اینماد معتبر نیست."})
			return
		}
		if input.Action == "approve" || input.Action == "submit" {
			ok, err := repository.StoreHasVerifiedDomain(ctx, tx, id, s.Domain)
			if err != nil {
				writeInternalError(w, err)
				return
			}
			if !ok {
				t01WriteJSON(w, 409, map[string]string{"error": "ابتدا دامنهٔ همین فروشگاه را تأیید و فعال کنید."})
				return
			}
		}
		var reviewer any
		if role == "admin" {
			reviewer = user
		}
		err = tx.QueryRowContext(ctx, `INSERT INTO store_trust(store_id,platform_verified,enamad_status,enamad_domain,enamad_id,enamad_code,revision,reviewed_by)
    VALUES($1,$2,$3,$4,$5,$6,1,$7)
    ON CONFLICT(store_id) DO UPDATE SET platform_verified=EXCLUDED.platform_verified,enamad_status=EXCLUDED.enamad_status,
    enamad_domain=EXCLUDED.enamad_domain,enamad_id=EXCLUDED.enamad_id,enamad_code=EXCLUDED.enamad_code,
    revision=store_trust.revision+1,reviewed_by=EXCLUDED.reviewed_by,updated_at=now()
    WHERE store_trust.revision=$8 RETURNING revision`, id, s.PlatformVerified, s.Status, s.Domain, s.EnamadID, s.Code, reviewer, *input.Revision).Scan(&s.Revision)
		if errors.Is(err, sql.ErrNoRows) {
			changed()
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO audit_logs(id,operator,action,category,details) VALUES($1,$2,$3,'store_status',$4)`, "trust-"+uuid.NewString(), user, "store_trust_"+input.Action, id); err != nil {
			writeInternalError(w, err)
			return
		}
		switch input.Action {
		case "submit":
			err = repository.NotifyCenterReviewers(ctx, tx, "trust", id, "درخواست بررسی اینماد فروشگاه")
		case "approve", "reject":
			err = repository.NotifyCenterDecision(ctx, tx, "trust", id, s.Status, "")
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if err = tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, 200, s)
	}
}
