package main

import (
	"database/sql"
	"net/http"
	"time"
)

// RegistrationStats is the small, read-only snapshot shown in the super-admin
// campaign dashboard. The day boundaries intentionally use the database clock
// so the figures match the rest of the admin insight queries.
type registrationStatsEntity struct {
	Total     int64 `json:"total"`
	Today     int64 `json:"today"`
	Yesterday int64 `json:"yesterday"`
}

type registrationStatsResponse struct {
	Users       registrationStatsEntity `json:"users"`
	Stores      registrationStatsEntity `json:"stores"`
	Suppliers   registrationStatsEntity `json:"suppliers"`
	GeneratedAt time.Time               `json:"generatedAt"`
}

// handleAdminRegistrationStats serves GET /api/v1/admin/registration-stats.
// Store counts exclude the platform's central store: campaign reporting is
// about customer-created dropshipper storefronts.
func handleAdminRegistrationStats(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}

	var response registrationStatsResponse
	err := db.QueryRowContext(r.Context(), `
		SELECT
			(SELECT COUNT(*) FROM users),
			(SELECT COUNT(*) FROM users WHERE created_at >= CURRENT_DATE AND created_at < CURRENT_DATE + INTERVAL '1 day'),
			(SELECT COUNT(*) FROM users WHERE created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE),
			(SELECT COUNT(*) FROM stores WHERE owner_type <> 'central'),
			(SELECT COUNT(*) FROM stores WHERE owner_type <> 'central' AND created_at >= CURRENT_DATE AND created_at < CURRENT_DATE + INTERVAL '1 day'),
			(SELECT COUNT(*) FROM stores WHERE owner_type <> 'central' AND created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE),
			(SELECT COUNT(*) FROM suppliers),
			(SELECT COUNT(*) FROM suppliers WHERE created_at >= CURRENT_DATE AND created_at < CURRENT_DATE + INTERVAL '1 day'),
			(SELECT COUNT(*) FROM suppliers WHERE created_at >= CURRENT_DATE - INTERVAL '1 day' AND created_at < CURRENT_DATE)
	`).Scan(
		&response.Users.Total, &response.Users.Today, &response.Users.Yesterday,
		&response.Stores.Total, &response.Stores.Today, &response.Stores.Yesterday,
		&response.Suppliers.Total, &response.Suppliers.Today, &response.Suppliers.Yesterday,
	)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	response.GeneratedAt = time.Now().UTC()
	t01WriteJSON(w, http.StatusOK, response)
}
