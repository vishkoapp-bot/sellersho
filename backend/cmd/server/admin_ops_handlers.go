package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/drup/platform/internal/contentpolicy"
	"github.com/drup/platform/internal/repository"
	"github.com/google/uuid"
)

// Team 01 (Phase 2, live parity): admin operational APIs (MASTER-AUDIT
// D15, excluding supplier parts already done by Team 06:
// admin/suppliers/list|records|shipping-methods and admin/store-intel/
// suppliers are NOT duplicated here).
//
// Staff and jobs are priority (they block admin completeness): jobs
// lists job_runs (migration 202610310008 calls it "persisted history
// for the admin jobs tab"); staff has no handler in the extracted
// live symbols, so it is registered with the confirmed path/role and
// a TODO U54 stub, never a guessed implementation.
// Money-out summaries, where present, count only
// completed/transfer_confirmed payout_requests (Team 02, D32).

// --- banners (D15) ----------------------------------------------------------

type adminBannerUpdate struct {
	Title     string     `json:"title"`
	Subtitle  string     `json:"subtitle"`
	ImageURL  string     `json:"imageUrl"`
	LinkURL   string     `json:"linkUrl"`
	Position  string     `json:"position"`
	SortOrder int        `json:"sortOrder"`
	IsActive  bool       `json:"isActive"`
	StartsAt  *time.Time `json:"startsAt"`
	EndsAt    *time.Time `json:"endsAt"`
}

func validateAdminBanner(w http.ResponseWriter, r *http.Request, db contentpolicy.Querier, banner *adminBannerUpdate, previousImage string) bool {
	limits, err := contentpolicy.LoadLimits(r.Context(), db)
	if err != nil {
		writeInternalError(w, err)
		return false
	}
	banner.Title = strings.TrimSpace(banner.Title)
	banner.ImageURL = strings.TrimSpace(banner.ImageURL)
	banner.LinkURL = strings.TrimSpace(banner.LinkURL)
	var message string
	switch {
	case banner.Title == "" || !contentpolicy.ValidText(banner.Title, limits.BannerTitle) || !contentpolicy.ValidText(banner.Subtitle, limits.BannerSubtitle):
		message = "طول یا محتوای عنوان و زیرعنوان بنر معتبر نیست."
	case !contentpolicy.UploadPath(banner.ImageURL, "banners") && (banner.ImageURL != previousImage || !validImportedBannerImage(previousImage)):
		message = "لطفاً تصویر بنر را بارگذاری کنید."
	case !validCentralDestination(banner.LinkURL):
		message = "مقصد بنر را از صفحات، کالاها یا دسته‌های سایت انتخاب کنید."
	case banner.Position != "hero" && banner.Position != "secondary" && banner.Position != "promo" && banner.Position != "tile":
		message = "جایگاه نمایش بنر معتبر نیست."
	case banner.StartsAt != nil && banner.EndsAt != nil && !banner.StartsAt.Before(*banner.EndsAt):
		message = "زمان پایان نمایش باید بعد از زمان شروع باشد."
	}
	if message == "" {
		return true
	}
	t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": message})
	return false
}

func handleT01AdminBanners(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		rows, err := db.QueryContext(r.Context(),
			`SELECT id, title, subtitle, image_url, link_url, position, sort_order, is_active, starts_at, ends_at
			FROM banners ORDER BY sort_order ASC, id ASC`)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer rows.Close()
		out := []map[string]interface{}{}
		for rows.Next() {
			var id, title, imageURL, position string
			var subtitle, linkURL sql.NullString
			var sortOrder int
			var isActive bool
			var starts, ends sql.NullTime
			if err := rows.Scan(&id, &title, &subtitle, &imageURL, &linkURL, &position, &sortOrder, &isActive, &starts, &ends); err != nil {
				writeInternalError(w, err)
				return
			}
			out = append(out, map[string]interface{}{
				"id": id, "title": title, "subtitle": subtitle.String, "imageUrl": imageURL,
				"linkUrl": linkURL.String, "position": position, "sortOrder": sortOrder,
				"isActive": isActive, "startsAt": t01NullTime(starts), "endsAt": t01NullTime(ends),
			})
		}
		if err := rows.Err(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"banners": out})
	case http.MethodPost:
		req := adminBannerUpdate{Position: "hero", IsActive: true}
		r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
		if !decodeContentInput(w, r, &req, false) {
			return
		}
		if req.Position == "" {
			req.Position = "hero"
		}
		if !validateAdminBanner(w, r, db, &req, "") {
			return
		}
		id := uuid.NewString()
		if _, err := db.ExecContext(r.Context(),
			`INSERT INTO banners (id, title, subtitle, image_url, link_url, position, sort_order, is_active, starts_at, ends_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
			id, req.Title, nullIfEmpty(req.Subtitle), req.ImageURL, nullIfEmpty(req.LinkURL),
			req.Position, req.SortOrder, req.IsActive, req.StartsAt, req.EndsAt); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

func t01NullTime(t sql.NullTime) interface{} {
	if !t.Valid {
		return nil
	}
	return t.Time.Format(time.RFC3339)
}

func handleT01AdminBannerByID(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	if t01DBNil(w, db) {
		return
	}
	ctx := r.Context()
	if _, err := uuid.Parse(id); err != nil {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "بنر پیدا نشد."})
		return
	}
	switch r.Method {
	case http.MethodGet, http.MethodPut, http.MethodPatch:
		var banner adminBannerUpdate
		var patch json.RawMessage
		if r.Method != http.MethodGet {
			r.Body = http.MaxBytesReader(w, r.Body, 32<<10)
			if !decodeContentInput(w, r, &patch, false) {
				return
			}
		}
		query := `SELECT title, COALESCE(subtitle, ''), image_url, COALESCE(link_url, ''), position, sort_order, is_active, starts_at, ends_at FROM banners WHERE id = $1`
		var row *sql.Row
		var tx *sql.Tx
		if r.Method == http.MethodGet {
			row = db.QueryRowContext(ctx, query, id)
		} else {
			var err error
			tx, err = db.BeginTx(ctx, nil)
			if err != nil {
				writeInternalError(w, err)
				return
			}
			defer tx.Rollback()
			row = tx.QueryRowContext(ctx, query+` FOR UPDATE`, id)
		}
		err := row.Scan(&banner.Title, &banner.Subtitle, &banner.ImageURL, &banner.LinkURL, &banner.Position, &banner.SortOrder, &banner.IsActive, &banner.StartsAt, &banner.EndsAt)
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"Banner not found"}`, http.StatusNotFound)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if r.Method == http.MethodGet {
			t01WriteJSON(w, http.StatusOK, struct {
				ID string `json:"id"`
				adminBannerUpdate
			}{ID: id, adminBannerUpdate: banner})
			return
		}
		previousImage := banner.ImageURL
		decoder := json.NewDecoder(strings.NewReader(string(patch)))
		decoder.DisallowUnknownFields()
		if len(patch) == 0 || patch[0] != '{' || decoder.Decode(&banner) != nil {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "اطلاعات ویرایش بنر معتبر نیست."})
			return
		}
		if !validateAdminBanner(w, r, tx, &banner, previousImage) {
			return
		}
		if _, err := tx.ExecContext(ctx, `UPDATE banners SET title=$2, subtitle=$3, image_url=$4, link_url=$5,
			position=$6, sort_order=$7, is_active=$8, starts_at=$9, ends_at=$10, updated_at=NOW() WHERE id=$1`,
			id, banner.Title, nullIfEmpty(banner.Subtitle), banner.ImageURL, nullIfEmpty(banner.LinkURL), banner.Position, banner.SortOrder, banner.IsActive, banner.StartsAt, banner.EndsAt); err != nil {
			writeInternalError(w, err)
			return
		}
		if err := tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
	case http.MethodDelete:
		res, err := db.ExecContext(ctx, `DELETE FROM banners WHERE id = $1`, id)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, `{"error":"Banner not found"}`, http.StatusNotFound)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

// handleT01AdminBannersSyncSections serves POST
// /api/v1/admin/banners/sync-sections.
// TODO: the live sync semantics (which sections are regenerated from
// banners) are unverified, so this route is registered with the
// confirmed path/role and a stub, never a guessed regeneration.
func handleT01AdminBannersSyncSections(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	t01Stub(w, r, "D15", "Banner-to-section sync semantics are unverified; no sections are modified by this stub.")
}

// --- homepage sections (D15) -------------------------------------------------

func handleT01AdminHomepageSections(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		sections := t01QueryHomepageSections(w, r, db, false)
		if sections == nil {
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"sections": sections})
	case http.MethodPost:
		var req struct {
			SectionType string          `json:"sectionType"`
			Title       string          `json:"title"`
			Config      json.RawMessage `json:"config"`
			SortOrder   int             `json:"sortOrder"`
			IsActive    *bool           `json:"isActive"`
		}
		if !decodeContentInput(w, r, &req, false) {
			return
		}
		if strings.TrimSpace(req.SectionType) == "" {
			http.Error(w, `{"error":"sectionType is required"}`, http.StatusBadRequest)
			return
		}
		if !validateHomepageContent(w, r, db, req.SectionType, &req.Title, req.Config) {
			return
		}
		active := true
		if req.IsActive != nil {
			active = *req.IsActive
		}
		cfg := req.Config
		if len(cfg) == 0 {
			cfg = []byte("{}")
		}
		id := uuid.NewString()
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer tx.Rollback()
		if _, err := tx.ExecContext(r.Context(),
			`INSERT INTO homepage_sections (id, section_type, title, config, sort_order, is_active)
			VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
			id, req.SectionType, nullIfEmpty(req.Title), string(cfg), req.SortOrder, active); err != nil {
			writeInternalError(w, err)
			return
		}
		if err := recordHomepageSectionHistory(r.Context(), tx, id, "created", t01ClaimsUserID(r)); err != nil {
			writeInternalError(w, err)
			return
		}
		if err := tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

// handleT01AdminHomepageSectionByID serves PUT/DELETE
// /api/v1/admin/homepage-sections/<id>.
func handleT01AdminHomepageSectionByID(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	if t01DBNil(w, db) {
		return
	}
	ctx := r.Context()
	switch r.Method {
	case http.MethodPut, http.MethodPatch:
		var req struct {
			SectionType string          `json:"sectionType"`
			Title       *string         `json:"title"`
			Config      json.RawMessage `json:"config"`
			SortOrder   *int            `json:"sortOrder"`
			IsActive    *bool           `json:"isActive"`
		}
		if !decodeContentInput(w, r, &req, false) || !validateHomepageContent(w, r, db, req.SectionType, req.Title, req.Config) {
			return
		}
		var config *string
		if len(req.Config) > 0 {
			value := string(req.Config)
			config = &value
		}
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer tx.Rollback()
		res, err := tx.ExecContext(ctx, `UPDATE homepage_sections SET
			section_type = COALESCE(NULLIF($2, ''), section_type),
			title = COALESCE($3, title), config = COALESCE($4::jsonb, config),
			sort_order = COALESCE($5, sort_order), is_active = COALESCE($6, is_active), updated_at = NOW()
			WHERE id = $1`, id, req.SectionType, req.Title, config, req.SortOrder, req.IsActive)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if count, _ := res.RowsAffected(); count == 0 {
			t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "Section not found"})
			return
		}
		if err := recordHomepageSectionHistory(ctx, tx, id, "updated", t01ClaimsUserID(r)); err != nil {
			writeInternalError(w, err)
			return
		}
		if err := tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
	case http.MethodDelete:
		// Keep the last snapshot before deleting the live row so a later
		// restore can be audited without reconstructing the old payload.
		tx, err := db.BeginTx(ctx, nil)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer tx.Rollback()
		if err := recordHomepageSectionHistory(ctx, tx, id, "deleted", t01ClaimsUserID(r)); err != nil {
			writeInternalError(w, err)
			return
		}
		res, err := tx.ExecContext(ctx, `DELETE FROM homepage_sections WHERE id = $1`, id)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, `{"error":"Section not found"}`, http.StatusNotFound)
			return
		}
		if err := tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

// handleT01AdminHomepageSectionsReorder serves PUT
// /api/v1/admin/homepage-sections/reorder. It accepts either
// {"order": [<id>, ...]} (positions assigned in array order) or
// {"sections": [{"id": ..., "sortOrder": ...}]}.
// TODO: the exact live reorder body is unverified; both shapes above
// are accepted so neither plausible caller breaks.
func handleT01AdminHomepageSectionsReorder(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodPut, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	type position struct {
		ID        string `json:"id"`
		SortOrder int    `json:"sortOrder"`
	}
	var body struct {
		Order    []string   `json:"order"`
		Sections []position `json:"sections"`
	}
	if !t01DecodeJSON(w, r, &body) {
		return
	}
	positions := body.Sections
	if len(body.Order) > 0 {
		positions = make([]position, len(body.Order))
		for i, id := range body.Order {
			positions[i] = position{ID: id, SortOrder: (i + 1) * 10}
		}
	}
	if len(positions) == 0 {
		t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "order or sections is required"})
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	for _, section := range positions {
		res, err := tx.ExecContext(ctx, `UPDATE homepage_sections SET sort_order = $1, updated_at = NOW() WHERE id = $2`, section.SortOrder, section.ID)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if count, _ := res.RowsAffected(); count == 0 {
			t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "Section not found"})
			return
		}
		if err := recordHomepageSectionHistory(ctx, tx, section.ID, "updated", t01ClaimsUserID(r)); err != nil {
			writeInternalError(w, err)
			return
		}
	}
	if err := tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "updated": len(positions)})
}

// recordHomepageSectionHistory snapshots the current section after a
// mutation. Older development databases may not yet have the optional
// history migration; in that case the mutation remains usable and the
// history endpoint returns an explicit empty list until migrations run.
type t01HomepageHistorySQL interface {
	QueryRowContext(context.Context, string, ...any) *sql.Row
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}

func recordHomepageSectionHistory(ctx context.Context, q t01HomepageHistorySQL, sectionID, action, actor string) error {
	// A *sql.Tx does not expose a cheap relation check without another query;
	// querying the snapshot itself keeps the helper usable inside the reorder
	// transaction and avoids writing guessed rows on legacy schemas.
	var sectionType string
	var title sql.NullString
	var config []byte
	var sortOrder int
	var active bool
	var starts, ends sql.NullTime
	err := q.QueryRowContext(ctx, `SELECT section_type, title, config, sort_order, is_active, starts_at, ends_at FROM homepage_sections WHERE id = $1`, sectionID).
		Scan(&sectionType, &title, &config, &sortOrder, &active, &starts, &ends)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		// The history migration is additive. A missing starts_at/ends_at or
		// history table must not turn a valid content mutation into a 500 on
		// an older development database.
		if strings.Contains(strings.ToLower(err.Error()), "does not exist") || strings.Contains(strings.ToLower(err.Error()), "undefined column") {
			return nil
		}
		return err
	}
	if strings.TrimSpace(actor) == "" {
		actor = "admin"
	}
	_, err = q.ExecContext(ctx, `INSERT INTO homepage_section_history
		(section_id, action, section_type, title, config, sort_order, is_active, starts_at, ends_at, changed_by)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10)`,
		sectionID, action, sectionType, title, string(config), sortOrder, active, nullTimeArg(starts), nullTimeArg(ends), actor)
	if err != nil && (strings.Contains(strings.ToLower(err.Error()), "does not exist") || strings.Contains(strings.ToLower(err.Error()), "undefined table")) {
		return nil
	}
	return err
}

func nullTimeArg(t sql.NullTime) interface{} {
	if !t.Valid {
		return nil
	}
	return t.Time
}

// handleT01AdminHomepageSectionsHistory serves GET
// /api/v1/admin/homepage-sections/history. The result is paginated and can
// optionally be narrowed to one section, so the admin UI can show a compact
// audit drawer instead of loading the entire change log.
func handleT01AdminHomepageSectionsHistory(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	limit := 50
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 100 {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "limit باید بین ۱ تا ۱۰۰ باشد."})
			return
		}
		limit = parsed
	}
	offset := 0
	if raw := strings.TrimSpace(r.URL.Query().Get("offset")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 0 {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "offset معتبر نیست."})
			return
		}
		offset = parsed
	}
	if !t01TableExists(r.Context(), db, "homepage_section_history") {
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"history": []interface{}{}, "hasMore": false, "limit": limit, "offset": offset})
		return
	}
	sectionID := strings.TrimSpace(r.URL.Query().Get("sectionId"))
	query := `SELECT id, section_id, action, section_type, title, config, sort_order, is_active, starts_at, ends_at, changed_by, changed_at
		FROM homepage_section_history`
	args := []interface{}{}
	if sectionID != "" {
		query += ` WHERE section_id = $1`
		args = append(args, sectionID)
	}
	query += ` ORDER BY changed_at DESC, id DESC LIMIT $` + strconv.Itoa(len(args)+1) + ` OFFSET $` + strconv.Itoa(len(args)+2)
	args = append(args, limit+1, offset)
	rows, err := db.QueryContext(r.Context(), query, args...)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	history := make([]map[string]interface{}, 0, limit+1)
	for rows.Next() {
		var id, sid, action, sectionType string
		var title, changedBy sql.NullString
		var config []byte
		var sortOrder int
		var active bool
		var starts, ends, changedAt sql.NullTime
		if err := rows.Scan(&id, &sid, &action, &sectionType, &title, &config, &sortOrder, &active, &starts, &ends, &changedBy, &changedAt); err != nil {
			writeInternalError(w, err)
			return
		}
		row := map[string]interface{}{
			"id": id, "sectionId": sid, "action": action, "sectionType": sectionType,
			"title": title.String, "config": json.RawMessage(config), "sortOrder": sortOrder,
			"isActive": active, "startsAt": t01NullTime(starts), "endsAt": t01NullTime(ends),
			"changedBy": changedBy.String, "changedAt": t01NullTime(changedAt),
		}
		history = append(history, row)
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	hasMore := len(history) > limit
	if hasMore {
		history = history[:limit]
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"history": history, "hasMore": hasMore, "limit": limit, "offset": offset})
}

// --- site content / static pages (D15) -----------------------------------------

// t01FlattenContent flattens a nested content map back to dotted keys.
func t01FlattenContent(prefix string, node map[string]interface{}, out map[string]string) {
	for k, v := range node {
		key := k
		if prefix != "" {
			key = prefix + "." + k
		}
		switch child := v.(type) {
		case map[string]interface{}:
			t01FlattenContent(key, child, out)
		case string:
			out[key] = child
		default:
			encoded, _ := json.Marshal(v)
			out[key] = string(encoded)
		}
	}
}

func handleT01AdminSiteContent(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		content := t01SiteContentMap(w, r, db)
		if content == nil {
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"content": content})
	case http.MethodPut, http.MethodPatch:
		var body struct {
			Content map[string]interface{} `json:"content"`
			Key     string                 `json:"key"`
			Value   string                 `json:"value"`
			Type    string                 `json:"valueType"`
		}
		if !decodeContentInput(w, r, &body, false) {
			return
		}
		flat := map[string]string{}
		if body.Content != nil {
			t01FlattenContent("", body.Content, flat)
		} else if body.Key != "" {
			flat[body.Key] = body.Value
		} else {
			http.Error(w, `{"error":"content or key+value is required"}`, http.StatusBadRequest)
			return
		}
		limits, err := contentpolicy.LoadLimits(r.Context(), db)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if !validSiteContentPatch(flat, limits) || (body.Type != "" && body.Type != "text") {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "مقدار تنظیمات یا متن ارسالی معتبر نیست."})
			return
		}
		tx, err := db.BeginTx(r.Context(), nil)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer tx.Rollback()
		for k, v := range flat {
			if _, err := tx.ExecContext(r.Context(),
				`INSERT INTO site_content (key, value, value_type) VALUES ($1, $2, 'text')
				ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, value_type = EXCLUDED.value_type, updated_at = NOW()`, k, v); err != nil {
				writeInternalError(w, err)
				return
			}
		}
		if err := tx.Commit(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "updated": len(flat)})
	default:
		writeMethodNotAllowed(w)
	}
}

func handleT01AdminStaticPages(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		pages := t01QueryStaticPages(w, r, db, false)
		if pages == nil {
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"pages": pages})
	case http.MethodPost:
		var req struct {
			Key       string `json:"key"`
			Title     string `json:"title"`
			Content   string `json:"content"`
			SortOrder int    `json:"sortOrder"`
			IsActive  *bool  `json:"isActive"`
		}
		if !decodeContentInput(w, r, &req, false) {
			return
		}
		if !validateStaticPage(w, r, db, req.Key, &req.Title, &req.Content) {
			return
		}
		active := true
		if req.IsActive != nil {
			active = *req.IsActive
		}
		if _, err := db.ExecContext(r.Context(),
			`INSERT INTO static_pages (key, title, content, sort_order, is_active)
			VALUES ($1, $2, $3, $4, $5)
			ON CONFLICT (key) DO UPDATE SET title = EXCLUDED.title, content = EXCLUDED.content,
				sort_order = EXCLUDED.sort_order, is_active = EXCLUDED.is_active, updated_at = NOW()`,
			req.Key, req.Title, req.Content, req.SortOrder, active); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "key": req.Key})
	default:
		writeMethodNotAllowed(w)
	}
}

func handleT01AdminStaticPageByKey(w http.ResponseWriter, r *http.Request, db *sql.DB, key string) {
	if t01DBNil(w, db) {
		return
	}
	ctx := r.Context()
	switch r.Method {
	case http.MethodGet:
		var title, content string
		var sortOrder int
		var isActive bool
		err := db.QueryRowContext(ctx,
			`SELECT title, content, sort_order, is_active FROM static_pages WHERE key = $1`, key).Scan(&title, &content, &sortOrder, &isActive)
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"Page not found"}`, http.StatusNotFound)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{
			"key": key, "title": title, "content": content, "sortOrder": sortOrder, "isActive": isActive,
		})
	case http.MethodPut, http.MethodPatch:
		var req struct {
			Title     *string `json:"title"`
			Content   *string `json:"content"`
			SortOrder *int    `json:"sortOrder"`
			IsActive  *bool   `json:"isActive"`
		}
		if !decodeContentInput(w, r, &req, false) {
			return
		}
		if !validateStaticPage(w, r, db, key, req.Title, req.Content) {
			return
		}
		var updatedKey string
		err := db.QueryRowContext(ctx, `UPDATE static_pages
			SET title = COALESCE($1, title), content = COALESCE($2, content),
			    sort_order = COALESCE($3, sort_order), is_active = COALESCE($4, is_active),
			    updated_at = NOW()
			WHERE key = $5 RETURNING key`, req.Title, req.Content, req.SortOrder, req.IsActive, key).Scan(&updatedKey)
		if err == sql.ErrNoRows {
			t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "صفحه برای ویرایش پیدا نشد."})
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "key": updatedKey})
	case http.MethodDelete:
		res, err := db.ExecContext(ctx, `DELETE FROM static_pages WHERE key = $1`, key)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		if n, _ := res.RowsAffected(); n == 0 {
			http.Error(w, `{"error":"Page not found"}`, http.StatusNotFound)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "key": key})
	default:
		writeMethodNotAllowed(w)
	}
}

// --- generic admin lists (D15) ---------------------------------------------------
// These lists return real table rows via t01ListRows; the exact live
// response envelope for each is unverified (TODO at each call site in
// main.go registration comments and in the final report).

func handleT01AdminGenericList(w http.ResponseWriter, r *http.Request, db *sql.DB, table, key, orderBy string) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	rows, _, err := t01ListRows(r.Context(), db, table, orderBy, t01Limit(r))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{key: rows})
}

// --- categories / warehouses (D15) -------------------------------------------------

func handleT01AdminCategories(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		handleT01AdminGenericList(w, r, db, "categories", "categories", "ORDER BY id ASC")
	case http.MethodPost:
		var req struct {
			ID       string `json:"id"`
			Title    string `json:"title"`
			Slug     string `json:"slug"`
			IconName string `json:"iconName"`
			Gradient string `json:"gradient"`
			ImageURL string `json:"imageUrl"`
		}
		if !t01DecodeJSON(w, r, &req) {
			return
		}
		if (req.ImageURL != "" && !contentpolicy.UploadPath(req.ImageURL, "banners") && !contentpolicy.UploadPath(req.ImageURL, "products")) ||
			!templateSlug.MatchString(req.Slug) || !contentpolicy.ValidText(req.Title, 200) ||
			!contentpolicy.PlainText(req.IconName, 100) || !contentpolicy.PlainText(req.Gradient, 200) {
			t01WriteJSON(w, http.StatusBadRequest, map[string]string{"error": "مشخصات دسته یا تصویر بارگذاری‌شده معتبر نیست."})
			return
		}
		if strings.TrimSpace(req.Title) == "" || strings.TrimSpace(req.Slug) == "" {
			http.Error(w, `{"error":"title and slug are required"}`, http.StatusBadRequest)
			return
		}
		id := req.ID
		if id == "" {
			id = "cat-" + uuid.NewString()
		}
		if _, err := db.ExecContext(r.Context(),
			`INSERT INTO categories (id, title, slug, icon_name, gradient, image_url)
			VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, slug = EXCLUDED.slug,
				icon_name = EXCLUDED.icon_name, gradient = EXCLUDED.gradient, image_url = EXCLUDED.image_url`,
			id, req.Title, req.Slug, req.IconName, nullIfEmpty(req.Gradient), nullIfEmpty(req.ImageURL)); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

func handleT01AdminWarehouses(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		rows, err := db.QueryContext(r.Context(),
			`SELECT id, name, tapin_province_id, tapin_city_id, province_name, city_name, priority, is_active,
				COALESCE(to_jsonb(w)->>'return_address', ''), COALESCE(to_jsonb(w)->>'return_postal_code', '')
			FROM warehouses w ORDER BY priority ASC, id ASC`)
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer rows.Close()
		out := []map[string]interface{}{}
		for rows.Next() {
			var id, name, provinceName, cityName, returnAddress, returnPostalCode string
			var tapinProvince, tapinCity, priority int
			var isActive bool
			if err := rows.Scan(&id, &name, &tapinProvince, &tapinCity, &provinceName, &cityName, &priority, &isActive, &returnAddress, &returnPostalCode); err != nil {
				writeInternalError(w, err)
				return
			}
			out = append(out, map[string]interface{}{
				"id": id, "name": name, "tapinProvinceId": tapinProvince, "tapinCityId": tapinCity,
				"provinceName": provinceName, "cityName": cityName, "priority": priority, "isActive": isActive,
				"returnAddress": returnAddress, "returnPostalCode": returnPostalCode,
			})
		}
		if err := rows.Err(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"warehouses": out})
	case http.MethodPatch:
		var req struct {
			ID         string  `json:"id"`
			Address    *string `json:"returnAddress"`
			PostalCode *string `json:"returnPostalCode"`
		}
		if !t01DecodeJSON(w, r, &req) {
			return
		}
		id := strings.TrimSpace(req.ID)
		if id == "" || req.Address == nil || req.PostalCode == nil {
			http.Error(w, `{"error":"انبار، نشانی و کد پستی را مشخص کنید."}`, http.StatusBadRequest)
			return
		}
		address := strings.TrimSpace(*req.Address)
		postalCode := normalizePersianDigits(strings.TrimSpace(*req.PostalCode))
		if len([]rune(address)) > 500 || strings.ContainsRune(address, 0) || (postalCode != "" &&
			(len(postalCode) != 10 || strings.IndexFunc(postalCode, func(d rune) bool { return d < '0' || d > '9' }) >= 0)) ||
			(address == "" && postalCode != "") {
			http.Error(w, `{"error":"نشانی حداکثر ۵۰۰ نویسه و کد پستی در صورت ثبت دقیقاً ۱۰ رقم باشد."}`, http.StatusBadRequest)
			return
		}
		err := db.QueryRowContext(r.Context(), `UPDATE warehouses SET return_address=$2, return_postal_code=$3, updated_at=NOW()
			WHERE id=$1 RETURNING id`, id, address, postalCode).Scan(&id)
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"انبار پیدا نشد."}`, http.StatusNotFound)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]string{"id": id, "returnAddress": address, "returnPostalCode": postalCode})
	case http.MethodPost:
		var req struct {
			ID            string `json:"id"`
			Name          string `json:"name"`
			TapinProvince int    `json:"tapinProvinceId"`
			TapinCity     int    `json:"tapinCityId"`
			ProvinceName  string `json:"provinceName"`
			CityName      string `json:"cityName"`
			Priority      int    `json:"priority"`
		}
		if !t01DecodeJSON(w, r, &req) {
			return
		}
		if strings.TrimSpace(req.Name) == "" {
			http.Error(w, `{"error":"name is required"}`, http.StatusBadRequest)
			return
		}
		id := req.ID
		if id == "" {
			id = "wh-" + uuid.NewString()
		}
		if _, err := db.ExecContext(r.Context(),
			`INSERT INTO warehouses (id, name, tapin_province_id, tapin_city_id, province_name, city_name, priority)
			VALUES ($1, $2, $3, $4, $5, $6, $7)
			ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, tapin_province_id = EXCLUDED.tapin_province_id,
				tapin_city_id = EXCLUDED.tapin_city_id, province_name = EXCLUDED.province_name,
				city_name = EXCLUDED.city_name, priority = EXCLUDED.priority`,
			id, req.Name, req.TapinProvince, req.TapinCity, req.ProvinceName, req.CityName, req.Priority); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

// --- tickets / disputes / returns / reviews (D15) ----------------------------------

func handleT01AdminTicketReply(w http.ResponseWriter, r *http.Request, db *sql.DB, ticketID string) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	var req struct {
		Body       string `json:"body"`
		IsInternal bool   `json:"isInternal"`
	}
	if !decodeSupportJSON(w, r, &req) {
		return
	}
	req.Body = strings.TrimSpace(req.Body)
	if req.Body == "" || len([]rune(req.Body)) > 10000 || strings.ContainsRune(req.Body, '\x00') {
		writeSupportError(w, repository.ErrStoreInput)
		return
	}
	author := t01ClaimsUserID(r)
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	var status, requester, panel string
	if err := tx.QueryRowContext(ctx, `SELECT status,coalesce(requester_user_id::text,''),requester_role FROM support_tickets
 WHERE id=$1 AND (NOT $2 OR section='finance') FOR UPDATE`, ticketID, supportStaffFinanceOnly(r)).Scan(&status, &requester, &panel); err != nil {
		writeSupportError(w, err)
		return
	}
	message := staffSupportMessage{Body: req.Body, IsInternal: req.IsInternal}
	messageID := uuid.New()
	if keys := r.Header.Values("Idempotency-Key"); len(keys) > 0 {
		key, e := uuid.Parse(keys[0])
		if len(keys) != 1 || e != nil || key == uuid.Nil {
			writeSupportError(w, repository.ErrStoreInput)
			return
		}
		messageID = uuid.NewSHA1(uuid.NameSpaceOID, []byte("ticket-reply:"+ticketID+":"+author+":"+key.String()))
	}
	err = tx.QueryRowContext(ctx, `INSERT INTO support_ticket_messages(id,ticket_id,author_user_id,body,is_internal)
 VALUES($1,$2,$3::uuid,$4,$5) ON CONFLICT (id) DO NOTHING RETURNING id,created_at`, messageID, ticketID, author, req.Body, req.IsInternal).Scan(&message.ID, &message.CreatedAt)
	if err == sql.ErrNoRows {
		err = tx.QueryRowContext(ctx, `SELECT id,created_at FROM support_ticket_messages WHERE id=$1 AND ticket_id=$2 AND author_user_id=$3::uuid AND body=$4 AND is_internal=$5`, messageID, ticketID, author, req.Body, req.IsInternal).Scan(&message.ID, &message.CreatedAt)
		if err == sql.ErrNoRows {
			writeSupportError(w, repository.ErrSupportRequestConflict)
			return
		}
	} else if err == nil {
		err = tx.QueryRowContext(ctx, `UPDATE support_tickets SET updated_at=NOW(),status=CASE WHEN status='open' AND NOT $2 THEN 'assigned' ELSE status END WHERE id=$1 RETURNING status`, ticketID, req.IsInternal).Scan(&status)
		if err == nil && !req.IsInternal && requester != "" {
			if requester == author {
				err = repository.NotifyCenterReviewers(ctx, tx, "ticket", ticketID, "پاسخ جدید در تیکت")
			} else {
				err = repository.NotifyUser(ctx, tx, requester, repository.NotifKindTicketReply, "پاسخ پشتیبانی", "برای مشاهدهٔ پاسخ، تیکت را باز کنید.", map[string]any{"ticket_id": ticketID, "panel": panel, "event": "ticket_reply", "message_id": message.ID})
			}
		}
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if err = tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "ticketId": ticketID, "status": status, "message": message})
}

func handleT01AdminReviewByID(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	handleModerateReview(w, r, db, id, true)
}

// --- payouts / payments / customer withdrawals (D15) ---------------------------------

func handleT01AdminPayouts(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	rows, err := db.QueryContext(r.Context(),
		`SELECT id, COALESCE(store_id, ''), COALESCE(supplier_id, ''), recipient_type, recipient_name, shaba, bank_name, amount, status,
			COALESCE(available_balance, 0), COALESCE(rejection_reason, ''), created_at, processed_at,
			transfer_reference, transfer_confirmed_by, transfer_confirmed_at
		FROM payout_requests ORDER BY created_at DESC, id DESC LIMIT $1`, t01Limit(r))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, storeID, supplierID, recipientType, recipientName, shaba, bankName, status, rejection string
		var amount, available int64
		var created time.Time
		var processed sql.NullTime
		var transferRef, transferBy sql.NullString
		var transferAt sql.NullTime
		if err := rows.Scan(&id, &storeID, &supplierID, &recipientType, &recipientName, &shaba, &bankName, &amount, &status,
			&available, &rejection, &created, &processed, &transferRef, &transferBy, &transferAt); err != nil {
			writeInternalError(w, err)
			return
		}
		out = append(out, map[string]interface{}{
			"id": id, "storeId": storeID, "supplierId": supplierID, "recipientType": recipientType, "recipientName": recipientName,
			"shaba": shaba, "bankName": bankName, "amount": amount, "status": status,
			"availableBalance": available, "rejectionReason": rejection,
			"createdAt": created.Format(time.RFC3339), "processedAt": t01NullTime(processed),
			"transferReference": transferRef.String, "transferConfirmedBy": transferBy.String,
			"transferConfirmedAt": t01NullTime(transferAt),
		})
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	// NOTE (D32): callers must not treat "approved" as paid; only
	// completed/transfer_confirmed count as money out.
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"payouts": out})
}

func handleT01AdminCustomerWithdrawals(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	// Preserve the existing review/transfer wire fields, but never expose
	// retry identities or future storage-only columns.
	rows, err := db.QueryContext(r.Context(), `
		SELECT id, customer_id, customer_name, customer_mobile, account_holder_name,
		       sheba, bank_name, amount, status, rejection_reason, reviewed_by, reviewed_at,
		       transfer_reference, transfer_date, transfer_confirmed_by, transfer_confirmed_at,
		       created_at, updated_at
		FROM customer_withdrawal_requests ORDER BY created_at DESC, id DESC LIMIT $1`, t01Limit(r))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	fields, err := rows.Columns()
	if err != nil {
		writeInternalError(w, err)
		return
	}
	out := []map[string]any{}
	for rows.Next() {
		values := make([]any, len(fields))
		dest := make([]any, len(fields))
		for i := range dest {
			dest[i] = &values[i]
		}
		if err := rows.Scan(dest...); err != nil {
			writeInternalError(w, err)
			return
		}
		item := make(map[string]any, len(fields))
		for i, field := range fields {
			switch value := values[i].(type) {
			case []byte:
				item[field] = string(value)
			case time.Time:
				item[field] = value.Format(time.RFC3339)
			default:
				item[field] = value
			}
		}
		out = append(out, item)
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]any{"withdrawals": out})
}

// handleT01AdminCustomerWithdrawalReview serves POST
// /api/v1/admin/customer-withdrawals/<id>/review with
// {status: "approved"|"rejected", reason?}. Per migration
// 202610200002 §3.4, holds live in customer_wallets.locked_balance
// and NO journal exists until the paid transition: approval therefore
// writes no ledger entry, and rejection releases the lock.
func handleT01AdminCustomerWithdrawalReview(w http.ResponseWriter, r *http.Request, db *sql.DB, id string) {
	if !t01MethodOnly(w, r, http.MethodPost) || t01DBNil(w, db) {
		return
	}
	var req struct {
		Status string `json:"status"`
		Reason string `json:"reason"`
	}
	if !t01DecodeJSON(w, r, &req) {
		return
	}
	if req.Status != "approved" && req.Status != "rejected" {
		http.Error(w, `{"error":"status must be approved or rejected"}`, http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	tx, err := db.BeginTx(ctx, nil)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer tx.Rollback()
	var customerID string
	var amount int64
	var oldStatus string
	err = tx.QueryRowContext(ctx,
		`SELECT customer_id, amount, status FROM customer_withdrawal_requests WHERE id = $1 FOR UPDATE`,
		id).Scan(&customerID, &amount, &oldStatus)
	if err == sql.ErrNoRows {
		http.Error(w, `{"error":"Withdrawal not found"}`, http.StatusNotFound)
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	if oldStatus != "pending" {
		http.Error(w, `{"error":"Withdrawal is not pending"}`, http.StatusConflict)
		return
	}
	reviewer := t01ClaimsUserID(r)
	if req.Status == "rejected" {
		if _, err := tx.ExecContext(ctx,
			`UPDATE customer_withdrawal_requests SET status = 'rejected', rejection_reason = $1,
				reviewed_by = $2, reviewed_at = NOW(), updated_at = NOW() WHERE id = $3`,
			nullIfEmpty(req.Reason), reviewer, id); err != nil {
			writeInternalError(w, err)
			return
		}
		var released int64
		err := tx.QueryRowContext(ctx,
			`UPDATE customer_wallets SET locked_balance = locked_balance - $1
			 WHERE customer_id = $2::uuid AND locked_balance >= $1 RETURNING locked_balance`, amount, customerID).Scan(&released)
		if err == sql.ErrNoRows {
			http.Error(w, `{"error":"Withdrawal hold is missing or insufficient"}`, http.StatusConflict)
			return
		}
		if err != nil {
			writeInternalError(w, err)
			return
		}
	} else {
		if _, err := tx.ExecContext(ctx,
			`UPDATE customer_withdrawal_requests SET status = 'approved',
				reviewed_by = $1, reviewed_at = NOW(), updated_at = NOW() WHERE id = $2`,
			reviewer, id); err != nil {
			writeInternalError(w, err)
			return
		}
		// Approval alone writes no journal or wallet debit. Finance completes
		// the lifecycle through POST /admin/customer-withdrawals/{id}/
		// confirm-transfer after verifying the manual transfer reference
		// (migration 202610200002 §3.4, D32).
	}
	if err := repository.NotifyCenterDecision(ctx, tx, "withdrawal", id, req.Status, req.Reason); err != nil {
		writeInternalError(w, err)
		return
	}
	if err := tx.Commit(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"success": true, "id": id, "status": req.Status})
}

// --- newsletter subscribers / supplier promotions / products (D15) ------------------

func handleT01AdminNewsletterSubscribers(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	q := `SELECT id, store_id, mobile, email, status, source, created_at, unsubscribed_at
		FROM newsletter_subscribers WHERE 1 = 1`
	args := []interface{}{}
	if storeID := strings.TrimSpace(r.URL.Query().Get("storeId")); storeID != "" {
		args = append(args, storeID)
		q += ` AND store_id = $` + strconv.Itoa(len(args))
	}
	if status := strings.TrimSpace(r.URL.Query().Get("status")); status != "" {
		args = append(args, status)
		q += ` AND status = $` + strconv.Itoa(len(args))
	}
	q += ` ORDER BY created_at DESC LIMIT ` + strconv.Itoa(t01Limit(r))
	rows, err := db.QueryContext(r.Context(), q, args...)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, storeID, mobile, status, source string
		var email sql.NullString
		var created time.Time
		var unsub sql.NullTime
		if err := rows.Scan(&id, &storeID, &mobile, &email, &status, &source, &created, &unsub); err != nil {
			writeInternalError(w, err)
			return
		}
		out = append(out, map[string]interface{}{
			"id": id, "storeId": storeID, "mobile": mobile, "email": email.String,
			"status": status, "source": source, "createdAt": created.Format(time.RFC3339),
			"unsubscribedAt": t01NullTime(unsub),
		})
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"subscribers": out})
}

// D1 (Batch 4a): read-only admin list of failed PSP callback retries.
// Reads payment_callback_retries joined to payment_callback_events on
// psp_reference (the events table holds no retry foreign key) for the
// newest linked event's error/status. Read-only: no manual "retry now"
// action -- replaying a gateway callback can double-post a payment
// outcome, so that needs an explicit owner decision (and idempotency
// proof) in a separate change.
// No gateway-kind column exists in either table, so none is invented:
// pspReference is the payment reference and eventStatus is the linked
// event's status (received/captured/failed/rejected).
func handleT01AdminCallbackRetries(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	rows, err := db.QueryContext(r.Context(),
		`SELECT r.id, r.psp_reference, r.order_id, r.order_number, r.attempt_count,
			r.max_attempts, r.status, r.last_error, r.next_retry_at, r.created_at,
			r.updated_at, r.resolved_at, e.status, e.error, e.retry_count, e.received_at
		FROM payment_callback_retries r
		LEFT JOIN LATERAL (
			SELECT status, error, retry_count, received_at
			FROM payment_callback_events e
			WHERE e.psp_reference = r.psp_reference
			ORDER BY e.received_at DESC LIMIT 1
		) e ON TRUE
		ORDER BY r.created_at DESC LIMIT `+strconv.Itoa(t01Limit(r)))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, pspRef, status string
		var orderID, orderNumber sql.NullString
		var attemptCount, maxAttempts int
		var lastErr sql.NullString
		var nextRetry, created, updated time.Time
		var resolved sql.NullTime
		var eventStatus, eventErr sql.NullString
		var eventRetryCount sql.NullInt32
		var eventReceived sql.NullTime
		if err := rows.Scan(&id, &pspRef, &orderID, &orderNumber, &attemptCount,
			&maxAttempts, &status, &lastErr, &nextRetry, &created,
			&updated, &resolved, &eventStatus, &eventErr, &eventRetryCount, &eventReceived); err != nil {
			writeInternalError(w, err)
			return
		}
		// The retry row's own last_error is the last error of the retry
		// loop; fall back to the linked event's error when it is empty.
		lastError := lastErr.String
		if lastError == "" {
			lastError = eventErr.String
		}
		out = append(out, map[string]interface{}{
			"id": id, "pspReference": pspRef, "orderId": orderID.String,
			"orderNumber": orderNumber.String, "attemptCount": attemptCount,
			"maxAttempts": maxAttempts, "status": status, "lastError": lastError,
			"nextRetryAt": nextRetry.Format(time.RFC3339),
			"createdAt":   created.Format(time.RFC3339),
			"updatedAt":   updated.Format(time.RFC3339),
			"resolvedAt":  t01NullTime(resolved),
			"eventStatus": eventStatus.String, "eventError": eventErr.String,
			"eventRetryCount": eventRetryCount.Int32,
			"eventReceivedAt": t01NullTime(eventReceived),
		})
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"retries": out})
}

func handleT01AdminSupplierPromotions(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if t01DBNil(w, db) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		rows, err := db.QueryContext(r.Context(),
			`SELECT id, title, supplier_id, discount_type, discount_value, valid_until, status, created_at
			FROM supplier_promotions ORDER BY created_at DESC LIMIT $1`, t01Limit(r))
		if err != nil {
			writeInternalError(w, err)
			return
		}
		defer rows.Close()
		out := []map[string]interface{}{}
		for rows.Next() {
			var id, title, supplierID, discountType, validUntil, status string
			var discountValue int64
			var created time.Time
			if err := rows.Scan(&id, &title, &supplierID, &discountType, &discountValue, &validUntil, &status, &created); err != nil {
				writeInternalError(w, err)
				return
			}
			out = append(out, map[string]interface{}{
				"id": id, "title": title, "supplierId": supplierID, "discountType": discountType,
				"discountValue": discountValue, "validUntil": validUntil, "status": status,
				"createdAt": created.Format(time.RFC3339),
			})
		}
		if err := rows.Err(); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusOK, map[string]interface{}{"promotions": out})
	case http.MethodPost:
		var req struct {
			Title         string `json:"title"`
			SupplierID    string `json:"supplierId"`
			DiscountType  string `json:"discountType"`
			DiscountValue int64  `json:"discountValue"`
			ValidUntil    string `json:"validUntil"`
		}
		if !t01DecodeJSON(w, r, &req) {
			return
		}
		if strings.TrimSpace(req.Title) == "" || (req.DiscountType != "platform_fee_discount" && req.DiscountType != "warehouse_free_storage") {
			http.Error(w, `{"error":"title and a valid discountType are required"}`, http.StatusBadRequest)
			return
		}
		supplierID := req.SupplierID
		if supplierID == "" {
			supplierID = "all"
		}
		id := "promo-" + uuid.NewString()
		if _, err := db.ExecContext(r.Context(),
			`INSERT INTO supplier_promotions (id, title, supplier_id, discount_type, discount_value, valid_until)
			VALUES ($1, $2, $3, $4, $5, $6)`,
			id, req.Title, supplierID, req.DiscountType, req.DiscountValue, req.ValidUntil); err != nil {
			writeInternalError(w, err)
			return
		}
		t01WriteJSON(w, http.StatusCreated, map[string]interface{}{"success": true, "id": id})
	default:
		writeMethodNotAllowed(w)
	}
}

func handleT01AdminProductsMissingMeasurements(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	rows, err := db.QueryContext(r.Context(),
		`SELECT id, title, length_mm, width_mm, height_mm, weight_grams, measurement_status
		FROM products
		WHERE length_mm IS NULL OR width_mm IS NULL OR height_mm IS NULL OR weight_grams IS NULL
		ORDER BY id ASC LIMIT $1`, t01Limit(r))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, title, status string
		var length, width, height, weight sql.NullInt64
		if err := rows.Scan(&id, &title, &length, &width, &height, &weight, &status); err != nil {
			writeInternalError(w, err)
			return
		}
		out = append(out, map[string]interface{}{
			"id": id, "title": title,
			"lengthMm": t01NullInt(length), "widthMm": t01NullInt(width),
			"heightMm": t01NullInt(height), "weightGrams": t01NullInt(weight),
			"measurementStatus": status,
		})
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"products": out})
}

func t01NullInt(v sql.NullInt64) interface{} {
	if !v.Valid {
		return nil
	}
	return v.Int64
}

func handleT01AdminProductsImplicitAgreements(w http.ResponseWriter, r *http.Request, db *sql.DB) {
	if !t01MethodOnly(w, r, http.MethodGet) || t01DBNil(w, db) {
		return
	}
	// Same predicate as Team 06's supplier-side query
	// (ListSupplierImplicitAgreementProducts), without a supplier scope.
	rows, err := db.QueryContext(r.Context(),
		`SELECT id, title, supplier_id, implicit_agreement_until FROM products
		WHERE implicit_agreement = TRUE ORDER BY title ASC LIMIT $1`, t01Limit(r))
	if err != nil {
		writeInternalError(w, err)
		return
	}
	defer rows.Close()
	out := []map[string]interface{}{}
	for rows.Next() {
		var id, title, supplierID string
		var until sql.NullTime
		if err := rows.Scan(&id, &title, &supplierID, &until); err != nil {
			writeInternalError(w, err)
			return
		}
		out = append(out, map[string]interface{}{
			"id": id, "title": title, "supplierId": supplierID,
			"implicitAgreementUntil": t01NullTime(until),
		})
	}
	if err := rows.Err(); err != nil {
		writeInternalError(w, err)
		return
	}
	t01WriteJSON(w, http.StatusOK, map[string]interface{}{"products": out})
}
