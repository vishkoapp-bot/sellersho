package main

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/drup/platform/internal/auth"
	"github.com/drup/platform/internal/observability"
)

type monitoringBackendEvent struct {
	userID, role, requestID, path, method string
	fingerprint                           string
	auditAction                           string
	category, action                      string
	status                                int
	duration                              time.Duration
}

var monitoringBackendOnce sync.Once
var monitoringBackendQueue chan monitoringBackendEvent

func startMonitoringBackend(db *sql.DB) {
	if db == nil {
		return
	}
	monitoringBackendOnce.Do(func() {
		monitoringBackendQueue = make(chan monitoringBackendEvent, 512)
		go func() {
			ticker := time.NewTicker(24 * time.Hour)
			defer ticker.Stop()
			for {
				select {
				case <-ticker.C:
					ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
					_, _ = db.ExecContext(ctx, `DELETE FROM monitoring_events WHERE created_at<NOW()-INTERVAL '90 days'`)
					_, _ = db.ExecContext(ctx, `DELETE FROM monitoring_sessions WHERE last_seen_at<NOW()-INTERVAL '90 days' AND (revoked_at IS NOT NULL OR expires_at<NOW())`)
					cancel()
				case event := <-monitoringBackendQueue:
					ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
					if event.auditAction != "" {
						_, _ = db.ExecContext(ctx, `INSERT INTO monitoring_admin_audit(administrator_id,action,target_id,request_id) VALUES(NULLIF($1,'')::uuid,$2,$3,$4)`, event.userID, event.auditAction, event.path, event.requestID)
						cancel()
						continue
					}
					result, category, severity := "success", "backend", "low"
					if event.status >= 400 {
						result, severity = "failed", "medium"
					}
					if event.status >= 500 {
						category, severity = "error", "high"
					}
					action := "http_request"
					if event.category != "" {
						category = event.category
					}
					if event.action != "" {
						action = event.action
					}
					_, _ = db.ExecContext(ctx, `INSERT INTO monitoring_events(user_id,user_role,category,action,result,description,request_id,route,endpoint,http_method,http_status,severity,duration_ms,fingerprint)
			 VALUES(NULLIF($1,'')::uuid,$2,$3,$4,$5,'Backend HTTP outcome',$6,$7,$7,$8,$9,$10,$11,$12)`, event.userID, event.role, category, action, result, event.requestID, event.path, event.method, event.status, severity, int(event.duration.Milliseconds()), event.fingerprint)
					cancel()
				}
			}
		}()
	})
}

func monitorAuthenticationEvent(r *http.Request, userID, role, action string, status int) {
	if monitoringBackendQueue == nil {
		return
	}
	event := monitoringBackendEvent{userID: userID, role: role, action: action, category: "authentication", path: r.URL.Path, method: r.Method, status: status, requestID: observability.RequestID(r.Context())}
	select {
	case monitoringBackendQueue <- event:
	default:
	}
}

type monitoringResponseWriter struct {
	http.ResponseWriter
	status int
}

func (w *monitoringResponseWriter) WriteHeader(status int) {
	if w.status == 0 {
		w.status = status
		w.ResponseWriter.WriteHeader(status)
	}
}
func (w *monitoringResponseWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	return w.ResponseWriter.Write(b)
}
func (w *monitoringResponseWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }
func (w *monitoringResponseWriter) Flush() {
	if w.status == 0 {
		w.WriteHeader(http.StatusOK)
	}
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func captureMonitoringRequest(w http.ResponseWriter, r *http.Request, claims *auth.UserClaims, next http.HandlerFunc) {
	if monitoringBackendQueue == nil || strings.HasPrefix(r.URL.Path, "/api/v1/monitoring/") || strings.HasPrefix(r.URL.Path, "/api/v1/admin/monitoring/") {
		next(w, r)
		return
	}
	started := time.Now()
	rw := &monitoringResponseWriter{ResponseWriter: w}
	next(rw, r)
	status := rw.status
	if status == 0 {
		status = http.StatusOK
	}
	if status < 400 && (r.Method == http.MethodGet || r.Method == http.MethodHead || r.Method == http.MethodOptions) {
		return
	}
	if claims == nil || claims.UserID == "" {
		return
	}
	path := r.Pattern
	if path == "" {
		path = r.URL.Path
	}
	if len(path) > 300 {
		path = path[:300]
	}
	fingerprint := ""
	if status >= 500 {
		sum := sha256.Sum256([]byte(r.Method + "|" + path + "|" + strconv.Itoa(status)))
		fingerprint = hex.EncodeToString(sum[:])
	}
	event := monitoringBackendEvent{userID: claims.UserID, role: claims.Role, requestID: observability.RequestID(r.Context()), path: path, method: r.Method, status: status, duration: time.Since(started), fingerprint: fingerprint}
	select {
	case monitoringBackendQueue <- event:
	default:
	}
}
