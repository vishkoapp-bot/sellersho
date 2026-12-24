package main

import (
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/observability"
)

type monitoringClaims struct{ UserID, Role string }

var monitoringSecretPattern = regexp.MustCompile(`(?i)((?:authorization\s*[:=]\s*)?bearer\s+|(?:password|token|otp|authorization)\s*[:=]\s*)[^\s,;]+`)

func redactMonitoringText(value string) string {
	return monitoringSecretPattern.ReplaceAllString(value, "${1}[redacted]")
}

func monitorActor(r *http.Request) monitoringClaims {
	c, _ := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if c == nil {
		return monitoringClaims{}
	}
	return monitoringClaims{UserID: c.UserID, Role: c.Role}
}

func monitoringHandler(db *sql.DB, jwtService *auth.JWTService) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "private, no-store")
		if db == nil {
			http.Error(w, `{"error":"monitoring unavailable"}`, http.StatusServiceUnavailable)
			return
		}
		actor := monitorActor(r)
		if actor.UserID != "" && monitoringBackendQueue != nil {
			select {
			case monitoringBackendQueue <- monitoringBackendEvent{userID: actor.UserID, path: r.URL.Path, requestID: observability.RequestID(r.Context()), auditAction: "monitoring_access"}:
			default:
			}
		}
		path := strings.Trim(strings.TrimPrefix(r.URL.Path, "/api/v1/admin/monitoring"), "/")
		switch {
		case path == "summary" && r.Method == http.MethodGet:
			monitorSummary(w, r, db)
		case path == "users" && r.Method == http.MethodGet:
			monitorUsers(w, r, db)
		case path == "events" && r.Method == http.MethodGet:
			monitorEvents(w, r, db)
		case path == "sessions" && r.Method == http.MethodGet:
			monitorSessions(w, r, db)
		case path == "incidents" && r.Method == http.MethodGet:
			monitorIncidents(w, r, db)
		case path == "analytics" && r.Method == http.MethodGet:
			monitorAnalytics(w, r, db)
		case path == "performance" && r.Method == http.MethodGet:
			monitorPerformance(w, r, db)
		case path == "security" && r.Method == http.MethodGet:
			monitorSecurity(w, r, db)
		case path == "audit" && r.Method == http.MethodGet:
			monitorAudit(w, r, db)
		case strings.HasPrefix(path, "users/") && r.Method == http.MethodGet:
			monitorUserProfile(w, r, db, strings.TrimPrefix(path, "users/"))
		case path == "heartbeat" && r.Method == http.MethodPost:
			monitorHeartbeat(w, r, db, actor)
		case path == "errors" && r.Method == http.MethodPost:
			monitorClientError(w, r, db, actor)
		case path == "activity" && r.Method == http.MethodPost:
			monitorClientActivity(w, r, db, actor)
		case strings.HasPrefix(path, "incidents/") && r.Method == http.MethodPatch:
			monitorIncidentUpdate(w, r, db, actor, strings.TrimPrefix(path, "incidents/"))
		case strings.HasPrefix(path, "sessions/") && strings.HasSuffix(path, "/revoke") && r.Method == http.MethodPost:
			monitorRevoke(w, r, db, jwtService, actor, strings.TrimSuffix(strings.TrimPrefix(path, "sessions/"), "/revoke"))
		default:
			writeMethodNotAllowed(w)
		}
	}
}

func monitoringClientHandler(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			writeMethodNotAllowed(w)
			return
		}
		a := monitorActor(r)
		if strings.HasSuffix(r.URL.Path, "/heartbeat") {
			monitorHeartbeat(w, r, db, a)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/errors") {
			monitorClientError(w, r, db, a)
			return
		}
		if strings.HasSuffix(r.URL.Path, "/activity") {
			monitorClientActivity(w, r, db, a)
			return
		}
		http.NotFound(w, r)
	}
}

func monitorClientActivity(w http.ResponseWriter, r *http.Request, db *sql.DB, a monitoringClaims) {
	var in struct {
		RequestID  string `json:"requestId"`
		Route      string `json:"route"`
		Endpoint   string `json:"endpoint"`
		Method     string `json:"method"`
		Status     int    `json:"status"`
		Action     string `json:"action"`
		DurationMS int    `json:"durationMs"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&in) != nil {
		http.Error(w, `{"error":"invalid activity"}`, 400)
		return
	}
	for _, v := range []struct {
		p *string
		n int
	}{{&in.RequestID, 80}, {&in.Route, 300}, {&in.Endpoint, 300}, {&in.Method, 10}, {&in.Action, 100}} {
		if len(*v.p) > v.n {
			*v.p = (*v.p)[:v.n]
		}
	}
	if a.UserID == "" || in.Action == "" {
		http.Error(w, `{"error":"invalid activity"}`, 400)
		return
	}
	if in.DurationMS < 0 || in.DurationMS > 300000 {
		in.DurationMS = 0
	}
	result, severity := "success", "low"
	if in.Status >= 400 {
		result, severity = "failed", "medium"
	}
	if in.Status >= 500 {
		severity = "high"
	}
	_, err := db.ExecContext(r.Context(), `INSERT INTO monitoring_events(user_id,user_role,category,action,result,description,request_id,route,endpoint,http_method,http_status,severity,duration_ms) VALUES(NULLIF($1,'')::uuid,$2,'business',$3,$4,'API operation',$5,$6,$7,$8,$9,$10,$11)`, a.UserID, a.Role, in.Action, result, in.RequestID, in.Route, in.Endpoint, in.Method, in.Status, severity, in.DurationMS)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func monitorSummary(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	var registered, active, online, registrations, todayEvents, failed, errorsToday, security int64
	err := db.QueryRowContext(r.Context(), `SELECT
 (SELECT COUNT(*) FROM users),
 (SELECT COUNT(*) FROM users WHERE is_active),
 (SELECT COUNT(DISTINCT user_id) FROM monitoring_sessions WHERE revoked_at IS NULL AND expires_at>NOW() AND last_seen_at > NOW()-INTERVAL '2 minutes'),
 (SELECT COUNT(*) FROM users WHERE created_at >= date_trunc('day', NOW())),
 (SELECT COUNT(*) FROM monitoring_events WHERE created_at >= date_trunc('day', NOW())),
 (SELECT COUNT(*) FROM monitoring_events WHERE result='failed' AND created_at >= date_trunc('day', NOW())),
 (SELECT COUNT(*) FROM monitoring_events WHERE category='error' AND created_at >= date_trunc('day', NOW())),
 (SELECT COUNT(*) FROM monitoring_events WHERE category='security' AND created_at >= NOW()-INTERVAL '24 hours')`).Scan(
		&registered, &active, &online, &registrations, &todayEvents, &failed, &errorsToday, &security)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]int64{"registeredUsers": registered, "activeAccounts": active, "onlineUsers": online, "registrationsToday": registrations, "eventsToday": todayEvents, "failedEventsToday": failed, "errorsToday": errorsToday, "securityEvents24h": security})
}

func monitorUsers(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	limit, offset := monitorPage(r)
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	role := strings.TrimSpace(r.URL.Query().Get("role"))
	status := r.URL.Query().Get("status")
	online := r.URL.Query().Get("online") == "true"
	rows, err := db.QueryContext(r.Context(), `SELECT u.id::text,u.full_name,u.mobile,u.role,u.is_active,u.created_at,
 COALESCE(GREATEST((SELECT MAX(s.last_seen_at) FROM monitoring_sessions s WHERE s.user_id=u.id),(SELECT MAX(e.created_at) FROM monitoring_events e WHERE e.user_id=u.id)),u.created_at) AS last_activity,
 (SELECT COUNT(*) FROM monitoring_sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at>NOW() AND s.last_seen_at>NOW()-INTERVAL '2 minutes'),
 (SELECT COUNT(*) FROM monitoring_events e WHERE e.user_id=u.id AND e.category='error' AND e.created_at>NOW()-INTERVAL '7 days')
 FROM users u
 WHERE ($1='' OR u.full_name ILIKE '%'||$1||'%' OR u.mobile ILIKE '%'||$1||'%' OR u.id::text ILIKE '%'||$1||'%' OR COALESCE(u.email,'') ILIKE '%'||$1||'%' OR EXISTS(SELECT 1 FROM stores st WHERE st.owner_user_id=u.id AND st.name ILIKE '%'||$1||'%'))
 AND ($2='' OR u.role=$2) AND ($3='' OR ($3='active' AND u.is_active) OR ($3='inactive' AND NOT u.is_active))
 AND (NOT $4 OR EXISTS(SELECT 1 FROM monitoring_sessions live WHERE live.user_id=u.id AND live.revoked_at IS NULL AND live.expires_at>NOW() AND live.last_seen_at>NOW()-INTERVAL '2 minutes'))
 ORDER BY last_activity DESC,u.created_at DESC LIMIT $5 OFFSET $6`, q, role, status, online, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type item struct {
		ID             string    `json:"id"`
		Name           string    `json:"name"`
		Mobile         string    `json:"mobile"`
		Role           string    `json:"role"`
		Active         bool      `json:"active"`
		RegisteredAt   time.Time `json:"registeredAt"`
		LastActivity   time.Time `json:"lastActivity"`
		OnlineSessions int       `json:"onlineSessions"`
		RecentErrors   int       `json:"recentErrors"`
	}
	users := []item{}
	for rows.Next() {
		var u item
		if err = rows.Scan(&u.ID, &u.Name, &u.Mobile, &u.Role, &u.Active, &u.RegisteredAt, &u.LastActivity, &u.OnlineSessions, &u.RecentErrors); err != nil {
			writeInternalError(w, err)
			return
		}
		users = append(users, u)
	}
	if err = rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"users": users, "limit": limit, "offset": offset})
}

func monitorEvents(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	limit, offset := monitorPage(r)
	userID := r.URL.Query().Get("userId")
	category := r.URL.Query().Get("category")
	rows, err := db.QueryContext(r.Context(), `SELECT e.id::text,COALESCE(e.user_id::text,''),e.user_role,e.category,e.action,e.result,e.description,e.request_id,e.route,e.component,e.endpoint,e.http_method,e.http_status,e.error_code,e.fingerprint,e.severity,e.created_at,COALESCE(s.status,'new'),e.diagnostics
	 FROM monitoring_events e LEFT JOIN monitoring_incident_state s ON s.fingerprint=e.fingerprint WHERE ($1='' OR e.user_id::text=$1) AND ($2='' OR e.category=$2) ORDER BY e.created_at DESC LIMIT $3 OFFSET $4`, userID, category, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type event struct {
		ID             string          `json:"id"`
		UserID         string          `json:"userId"`
		Role           string          `json:"role"`
		Category       string          `json:"category"`
		Action         string          `json:"action"`
		Result         string          `json:"result"`
		Description    string          `json:"description"`
		RequestID      string          `json:"requestId"`
		Route          string          `json:"route"`
		Component      string          `json:"component"`
		Endpoint       string          `json:"endpoint"`
		Method         string          `json:"method"`
		Status         int             `json:"status"`
		ErrorCode      string          `json:"errorCode"`
		Fingerprint    string          `json:"fingerprint"`
		Severity       string          `json:"severity"`
		CreatedAt      time.Time       `json:"createdAt"`
		IncidentStatus string          `json:"incidentStatus"`
		Diagnostics    json.RawMessage `json:"diagnostics,omitempty"`
	}
	events := []event{}
	for rows.Next() {
		var e event
		if err = rows.Scan(&e.ID, &e.UserID, &e.Role, &e.Category, &e.Action, &e.Result, &e.Description, &e.RequestID, &e.Route, &e.Component, &e.Endpoint, &e.Method, &e.Status, &e.ErrorCode, &e.Fingerprint, &e.Severity, &e.CreatedAt, &e.IncidentStatus, &e.Diagnostics); err != nil {
			writeInternalError(w, err)
			return
		}
		events = append(events, e)
	}
	if err = rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"events": events, "limit": limit, "offset": offset})
}

func monitorSessions(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	limit, offset := monitorPage(r)
	userID := r.URL.Query().Get("userId")
	rows, err := db.QueryContext(r.Context(), `SELECT s.session_ref,s.user_id::text,u.full_name,s.role,s.route,s.device,s.browser,s.os,s.started_at,s.last_seen_at,s.expires_at,s.revoked_at
 FROM monitoring_sessions s JOIN users u ON u.id=s.user_id WHERE ($1='' OR s.user_id::text=$1) ORDER BY s.last_seen_at DESC LIMIT $2 OFFSET $3`, userID, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type session struct {
		Ref        string     `json:"ref"`
		UserID     string     `json:"userId"`
		Name       string     `json:"name"`
		Role       string     `json:"role"`
		Route      string     `json:"route"`
		Device     string     `json:"device"`
		Browser    string     `json:"browser"`
		OS         string     `json:"os"`
		StartedAt  time.Time  `json:"startedAt"`
		LastSeenAt time.Time  `json:"lastSeenAt"`
		ExpiresAt  time.Time  `json:"expiresAt"`
		RevokedAt  *time.Time `json:"revokedAt"`
	}
	items := []session{}
	for rows.Next() {
		var s session
		var revoked sql.NullTime
		if err = rows.Scan(&s.Ref, &s.UserID, &s.Name, &s.Role, &s.Route, &s.Device, &s.Browser, &s.OS, &s.StartedAt, &s.LastSeenAt, &s.ExpiresAt, &revoked); err != nil {
			writeInternalError(w, err)
			return
		}
		if revoked.Valid {
			value := revoked.Time
			s.RevokedAt = &value
		}
		items = append(items, s)
	}
	if err = rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"sessions": items})
}

func monitorHeartbeat(w http.ResponseWriter, r *http.Request, db *sql.DB, a monitoringClaims) {
	var in struct {
		SessionRef, Route, Device, Browser, OS string
		ExpiresAt                              time.Time
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in) != nil || in.SessionRef == "" || len(in.SessionRef) > 100 {
		http.Error(w, `{"error":"invalid heartbeat"}`, 400)
		return
	}
	if len(in.Route) > 300 {
		in.Route = in.Route[:300]
	}
	if len(in.Device) > 120 {
		in.Device = in.Device[:120]
	}
	if len(in.Browser) > 120 {
		in.Browser = in.Browser[:120]
	}
	if len(in.OS) > 120 {
		in.OS = in.OS[:120]
	}
	claims, ok := r.Context().Value(userClaimsKey).(*auth.UserClaims)
	if !ok || claims == nil || claims.ExpiresAt == nil || claims.UserID != a.UserID {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	// Revocation expiry must match the signed JWT, never a browser value.
	in.ExpiresAt = claims.ExpiresAt.Time
	token := strings.TrimSpace(strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer "))
	if token == "" {
		http.Error(w, `{"error":"unauthorized"}`, http.StatusUnauthorized)
		return
	}
	digest := sha256.Sum256([]byte(token))
	_, err := db.ExecContext(r.Context(), `INSERT INTO monitoring_sessions(user_id,session_ref,token_digest,role,route,device,browser,os,expires_at)
	 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(session_ref) DO UPDATE SET route=EXCLUDED.route,device=EXCLUDED.device,browser=EXCLUDED.browser,os=EXCLUDED.os,last_seen_at=NOW(),expires_at=EXCLUDED.expires_at,token_digest=EXCLUDED.token_digest WHERE monitoring_sessions.user_id=EXCLUDED.user_id AND monitoring_sessions.revoked_at IS NULL`, a.UserID, in.SessionRef, hex.EncodeToString(digest[:]), a.Role, in.Route, in.Device, in.Browser, in.OS, in.ExpiresAt)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func monitorClientError(w http.ResponseWriter, r *http.Request, db *sql.DB, a monitoringClaims) {
	var in struct {
		RequestID, Route, PageURL, Component, Endpoint, Method, Action, Message, ErrorCode, Stack, AppVersion, CommitSHA string
		Status                                                                                                           int
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&in) != nil {
		http.Error(w, `{"error":"invalid error event"}`, 400)
		return
	}
	for _, v := range []struct {
		p *string
		n int
	}{{&in.Route, 300}, {&in.PageURL, 500}, {&in.Component, 160}, {&in.Endpoint, 300}, {&in.Method, 10}, {&in.Action, 100}, {&in.Message, 500}, {&in.ErrorCode, 100}, {&in.Stack, 4000}, {&in.AppVersion, 80}, {&in.CommitSHA, 80}, {&in.RequestID, 80}} {
		if len(*v.p) > v.n {
			*v.p = (*v.p)[:v.n]
		}
	}
	// Stack data is restricted to the diagnostic JSON column, available only via Super Admin endpoints.
	in.Message = redactMonitoringText(in.Message)
	in.Stack = redactMonitoringText(in.Stack)
	in.ErrorCode = redactMonitoringText(in.ErrorCode)
	sum := sha256.Sum256([]byte(in.ErrorCode + "|" + in.Component + "|" + in.Endpoint + "|" + in.Message))
	diag, _ := json.Marshal(map[string]string{"stack": in.Stack, "appVersion": in.AppVersion, "commitSha": in.CommitSHA})
	_, err := db.ExecContext(r.Context(), `INSERT INTO monitoring_events(user_id,user_role,category,action,result,description,request_id,route,page_url,component,endpoint,http_method,http_status,error_code,fingerprint,severity,diagnostics)
 VALUES(NULLIF($1,'')::uuid,$2,'error',$3,'failed',$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'high',$14)`, a.UserID, a.Role, in.Action, in.Message, in.RequestID, in.Route, in.PageURL, in.Component, in.Endpoint, in.Method, in.Status, in.ErrorCode, hex.EncodeToString(sum[:]), string(diag))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusAccepted)
}

func monitorIncidentUpdate(w http.ResponseWriter, r *http.Request, db *sql.DB, a monitoringClaims, fingerprint string) {
	if len(fingerprint) != 64 {
		http.Error(w, `{"error":"invalid fingerprint"}`, 400)
		return
	}
	var exists bool
	if err := db.QueryRowContext(r.Context(), `SELECT EXISTS(SELECT 1 FROM monitoring_events WHERE fingerprint=$1 AND category='error')`, fingerprint).Scan(&exists); err != nil {
		writeInternalError(w, err)
		return
	}
	if !exists {
		http.NotFound(w, r)
		return
	}
	var in struct{ Status, AssignedTo, Notes, Reason string }
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&in) != nil {
		http.Error(w, `{"error":"invalid update"}`, 400)
		return
	}
	switch in.Status {
	case "new", "investigating", "identified", "fix_in_progress", "resolved", "reopened":
	default:
		http.Error(w, `{"error":"invalid status"}`, 400)
		return
	}
	if len(in.Notes) > 2000 {
		in.Notes = in.Notes[:2000]
	}
	if len(in.AssignedTo) > 100 {
		in.AssignedTo = in.AssignedTo[:100]
	}
	if len(in.Reason) > 500 {
		in.Reason = in.Reason[:500]
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	_, err = tx.ExecContext(r.Context(), `INSERT INTO monitoring_incident_state(fingerprint,status,assigned_to,notes,updated_by) VALUES($1,$2,$3,$4,NULLIF($5,'')::uuid) ON CONFLICT(fingerprint) DO UPDATE SET status=EXCLUDED.status,assigned_to=EXCLUDED.assigned_to,notes=EXCLUDED.notes,updated_by=EXCLUDED.updated_by,updated_at=NOW()`, fingerprint, in.Status, in.AssignedTo, in.Notes, a.UserID)
	if err == nil {
		_, err = tx.ExecContext(r.Context(), `INSERT INTO monitoring_admin_audit(administrator_id,action,target_id,reason,request_id) VALUES(NULLIF($1,'')::uuid,'incident_status',$2,$3,$4)`, a.UserID, fingerprint, in.Reason, observability.RequestID(r.Context()))
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func monitorRevoke(w http.ResponseWriter, r *http.Request, db *sql.DB, jwtService *auth.JWTService, a monitoringClaims, ref string) {
	if ref == "" {
		http.Error(w, `{"error":"invalid session"}`, 400)
		return
	}
	var in struct{ Reason string }
	_ = json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048)).Decode(&in)
	if len(in.Reason) > 500 {
		in.Reason = in.Reason[:500]
	}
	var digest string
	var expires time.Time
	if err := db.QueryRowContext(r.Context(), `SELECT token_digest,expires_at FROM monitoring_sessions WHERE session_ref=$1 AND revoked_at IS NULL`, ref).Scan(&digest, &expires); err != nil {
		if err == sql.ErrNoRows {
			http.NotFound(w, r)
		} else {
			writeInternalError(w, err)
		}
		return
	}
	if digest == "" || jwtService == nil || jwtService.RevokeDigest(r.Context(), digest, expires) != nil {
		http.Error(w, `{"error":"session revocation unavailable"}`, http.StatusServiceUnavailable)
		return
	}
	tx, err := db.BeginTx(r.Context(), nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	res, err := tx.ExecContext(r.Context(), `UPDATE monitoring_sessions SET revoked_at=NOW(),revoke_reason=$2 WHERE session_ref=$1 AND revoked_at IS NULL`, ref, in.Reason)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	n, _ := res.RowsAffected()
	if n == 0 {
		http.NotFound(w, r)
		return
	}
	if _, err = tx.ExecContext(r.Context(), `INSERT INTO monitoring_admin_audit(administrator_id,action,target_id,reason,request_id) VALUES(NULLIF($1,'')::uuid,'session_revoked',$2,$3,$4)`, a.UserID, ref, in.Reason, observability.RequestID(r.Context())); err != nil {
		writeInternalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func monitorPage(r *http.Request) (int, int) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	if limit < 1 {
		limit = 50
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	return limit, offset
}
