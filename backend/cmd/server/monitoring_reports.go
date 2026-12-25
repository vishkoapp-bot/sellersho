package main

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"time"

	"github.com/google/uuid"
)

func monitorUserProfile(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	if _, err := uuid.Parse(id); err != nil {
		http.Error(w, `{"error":"invalid user ID"}`, http.StatusBadRequest)
		return
	}
	var name, mobile, email, role string
	var active bool
	var created time.Time
	var locked sql.NullTime
	var stores, errors, sessions int64
	err := db.QueryRowContext(r.Context(), `SELECT u.full_name,u.mobile,COALESCE(u.email,''),u.role,u.is_active,u.created_at,u.locked_until,
	 (SELECT COUNT(*) FROM stores s WHERE s.owner_user_id=u.id),
	 (SELECT COUNT(*) FROM monitoring_events e WHERE e.user_id=u.id AND e.category='error'),
	 (SELECT COUNT(*) FROM monitoring_sessions s WHERE s.user_id=u.id AND s.revoked_at IS NULL AND s.expires_at>NOW())
	 FROM users u WHERE u.id=$1`, id).Scan(&name, &mobile, &email, &role, &active, &created, &locked, &stores, &errors, &sessions)
	if err == sql.ErrNoRows {
		http.NotFound(w, r)
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	rows, err := db.QueryContext(r.Context(), `SELECT capability FROM user_capabilities WHERE user_id=$1 AND status='active' ORDER BY capability`, id)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	capabilities := []string{}
	for rows.Next() {
		var c string
		if err = rows.Scan(&c); err != nil {
			writeInternalError(w, err)
			return
		}
		capabilities = append(capabilities, c)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	var lockedUntil *time.Time
	if locked.Valid {
		v := locked.Time
		lockedUntil = &v
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"id": id, "name": name, "mobile": mobile, "email": email, "role": role, "active": active, "registeredAt": created, "lockedUntil": lockedUntil, "storeCount": stores, "errorCount": errors, "sessionCount": sessions, "capabilities": capabilities})
}

func monitorIncidents(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	limit, offset := monitorPage(r)
	status := r.URL.Query().Get("status")
	rows, err := db.QueryContext(r.Context(), `SELECT e.fingerprint,COUNT(*),COUNT(DISTINCT e.user_id),MIN(e.created_at),MAX(e.created_at),
	 COALESCE(MAX(s.status),'new'),COALESCE(MAX(s.assigned_to),''),COALESCE(MAX(s.notes),''),
	 (ARRAY_AGG(e.description ORDER BY e.created_at DESC))[1],(ARRAY_AGG(e.endpoint ORDER BY e.created_at DESC))[1],
	 (ARRAY_AGG(e.component ORDER BY e.created_at DESC))[1]
	 FROM monitoring_events e LEFT JOIN monitoring_incident_state s ON s.fingerprint=e.fingerprint
	 WHERE e.category='error' AND e.fingerprint<>'' AND ($1='' OR COALESCE(s.status,'new')=$1)
	 GROUP BY e.fingerprint ORDER BY MAX(e.created_at) DESC LIMIT $2 OFFSET $3`, status, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type incident struct {
		Fingerprint   string    `json:"fingerprint"`
		Occurrences   int64     `json:"occurrences"`
		AffectedUsers int64     `json:"affectedUsers"`
		FirstSeen     time.Time `json:"firstSeen"`
		LastSeen      time.Time `json:"lastSeen"`
		Status        string    `json:"status"`
		AssignedTo    string    `json:"assignedTo"`
		Notes         string    `json:"notes"`
		Message       string    `json:"message"`
		Endpoint      string    `json:"endpoint"`
		Component     string    `json:"component"`
	}
	items := []incident{}
	for rows.Next() {
		var v incident
		if err = rows.Scan(&v.Fingerprint, &v.Occurrences, &v.AffectedUsers, &v.FirstSeen, &v.LastSeen, &v.Status, &v.AssignedTo, &v.Notes, &v.Message, &v.Endpoint, &v.Component); err != nil {
			writeInternalError(w, err)
			return
		}
		items = append(items, v)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"incidents": items, "limit": limit, "offset": offset})
}

func monitorAnalytics(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	days, _ := strconv.Atoi(r.URL.Query().Get("days"))
	if days < 1 {
		days = 7
	}
	if days > 90 {
		days = 90
	}
	rows, err := db.QueryContext(r.Context(), `SELECT day::date,COUNT(DISTINCT e.user_id),COUNT(e.id) FILTER (WHERE e.result='success'),COUNT(e.id) FILTER (WHERE e.result='failed'),COUNT(e.id) FILTER (WHERE e.category='error')
	 FROM generate_series(date_trunc('day',NOW())-($1::int-1)*INTERVAL '1 day',date_trunc('day',NOW()),INTERVAL '1 day') day
	 LEFT JOIN monitoring_events e ON e.created_at>=day AND e.created_at<day+INTERVAL '1 day'
	 GROUP BY day ORDER BY day`, days)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type daily struct {
		Date        time.Time `json:"date"`
		ActiveUsers int64     `json:"activeUsers"`
		Success     int64     `json:"success"`
		Failed      int64     `json:"failed"`
		Errors      int64     `json:"errors"`
	}
	items := []daily{}
	for rows.Next() {
		var d daily
		if err = rows.Scan(&d.Date, &d.ActiveUsers, &d.Success, &d.Failed, &d.Errors); err != nil {
			writeInternalError(w, err)
			return
		}
		items = append(items, d)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"days": days, "daily": items})
}

func monitorPerformance(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	rows, err := db.QueryContext(r.Context(), `SELECT endpoint,COUNT(*),
	 percentile_cont(0.5) WITHIN GROUP (ORDER BY duration_ms),
	 percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms),
	 percentile_cont(0.99) WITHIN GROUP (ORDER BY duration_ms),
	 COUNT(*) FILTER (WHERE http_status>=500)
	 FROM monitoring_events WHERE duration_ms IS NOT NULL AND duration_ms>0 AND created_at>=NOW()-INTERVAL '24 hours'
	 GROUP BY endpoint HAVING COUNT(*)>=5 ORDER BY percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms) DESC LIMIT 50`)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type endpoint struct {
		Path         string  `json:"path"`
		Samples      int64   `json:"samples"`
		P50          float64 `json:"p50Ms"`
		P95          float64 `json:"p95Ms"`
		P99          float64 `json:"p99Ms"`
		ServerErrors int64   `json:"serverErrors"`
	}
	items := []endpoint{}
	for rows.Next() {
		var e endpoint
		if err = rows.Scan(&e.Path, &e.Samples, &e.P50, &e.P95, &e.P99, &e.ServerErrors); err != nil {
			writeInternalError(w, err)
			return
		}
		items = append(items, e)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"windowHours": 24, "source": "client_observed_api", "endpoints": items})
}

func monitorSecurity(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	rows, err := db.QueryContext(r.Context(), `SELECT u.id::text,u.full_name,u.role,u.failed_login_attempts,u.locked_until,
	 (SELECT COUNT(*) FROM monitoring_events e WHERE e.user_id=u.id AND e.result='failed' AND e.created_at>=NOW()-INTERVAL '24 hours')
	 FROM users u WHERE u.locked_until>NOW() OR u.failed_login_attempts>=3 OR
	 (SELECT COUNT(*) FROM monitoring_events e WHERE e.user_id=u.id AND e.result='failed' AND e.created_at>=NOW()-INTERVAL '24 hours')>=5
	 ORDER BY u.failed_login_attempts DESC LIMIT 100`)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type signal struct {
		UserID           string     `json:"userId"`
		Name             string     `json:"name"`
		Role             string     `json:"role"`
		FailedLogins     int        `json:"failedLogins"`
		LockedUntil      *time.Time `json:"lockedUntil"`
		FailedOperations int64      `json:"failedOperations24h"`
	}
	items := []signal{}
	for rows.Next() {
		var s signal
		var locked sql.NullTime
		if err = rows.Scan(&s.UserID, &s.Name, &s.Role, &s.FailedLogins, &locked, &s.FailedOperations); err != nil {
			writeInternalError(w, err)
			return
		}
		if locked.Valid {
			v := locked.Time
			s.LockedUntil = &v
		}
		items = append(items, s)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"signals": items, "windowHours": 24})
}

func monitorAudit(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	limit, offset := monitorPage(r)
	rows, err := db.QueryContext(r.Context(), `SELECT id::text,COALESCE(administrator_id::text,''),action,target_id,reason,request_id,created_at FROM monitoring_admin_audit ORDER BY (action='monitoring_access'),created_at DESC LIMIT $1 OFFSET $2`, limit, offset)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	type entry struct {
		ID              string    `json:"id"`
		AdministratorID string    `json:"administratorId"`
		Action          string    `json:"action"`
		TargetID        string    `json:"targetId"`
		Reason          string    `json:"reason"`
		RequestID       string    `json:"requestId"`
		CreatedAt       time.Time `json:"createdAt"`
	}
	items := []entry{}
	for rows.Next() {
		var v entry
		if err = rows.Scan(&v.ID, &v.AdministratorID, &v.Action, &v.TargetID, &v.Reason, &v.RequestID, &v.CreatedAt); err != nil {
			writeInternalError(w, err)
			return
		}
		items = append(items, v)
	}
	if rows.Err() != nil {
		writeInternalError(w, rows.Err())
		return
	}
	_ = json.NewEncoder(w).Encode(map[string]any{"actions": items, "limit": limit, "offset": offset})
}
