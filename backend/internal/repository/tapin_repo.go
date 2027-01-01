package repository

// Tapin data access (gaps 1, 2, 3 — Tapin completion).
//
// Everything Tapin-shaped that needs the database lives here so the
// HTTP handlers stay thin: the platform box catalogue (tapin_boxes,
// migration 202611050008), the
// platform default box id, a supplier's stored Tapin credentials and
// origin warehouse geo ids, the destination name -> Tapin geo code
// resolution over tapin_geo_snapshots, and the Tapin registration
// state on supplier_shipments.
//
// The token is only ever READ here (for server-side upstream calls);
// no method in this file returns it to an HTTP response.

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/drup/platform/internal/tapin"
)

var ErrTapinAttemptConflict = errors.New("Tapin registration is already attempted or shipment is not eligible")

type TapinRepository struct {
	db *sql.DB
	// tokenCipher decrypts stored supplier Tapin tokens. It is nil
	// when the caller did not configure encryption (tests, or a path
	// that never reads tokens): legacy plaintext still reads through,
	// but an "enc:v1:" value then fails closed instead of being
	// returned as a token. See WithTokenCipher.
	tokenCipher *tapin.TokenCipher
}

func NewTapinRepository(db *sql.DB) *TapinRepository {
	return &TapinRepository{db: db}
}

// WithTokenCipher attaches the Tapin token cipher (SEC-01). It returns
// the receiver so call sites can chain it on the constructor.
func (r *TapinRepository) WithTokenCipher(c *tapin.TokenCipher) *TapinRepository {
	r.tokenCipher = c
	return r
}

// --- Box catalogue -------------------------------------------------

// GetPlatformPostCatalogueCredentials reads an encrypted platform credential
// pair for use only in a server-side Post call.
func (r *TapinRepository) GetPlatformPostCatalogueCredentials(ctx context.Context) (shopID, token string, err error) {
	var shop, storedToken sql.NullString
	err = r.db.QueryRowContext(ctx, `SELECT tapin_platform_shop_id, tapin_platform_token
		FROM platform_settings WHERE id = 1`).Scan(&shop, &storedToken)
	if err == sql.ErrNoRows {
		return "", "", nil
	}
	if err != nil {
		return "", "", err
	}
	shopID = strings.TrimSpace(shop.String)
	stored := strings.TrimSpace(storedToken.String)
	if shopID == "" || stored == "" {
		return "", "", nil
	}
	token, err = r.tokenCipher.DecryptToken(stored)
	if err != nil {
		return "", "", err
	}
	return shopID, strings.TrimSpace(token), nil
}

// SavePlatformTapin replaces both validated values in a single write.
func (r *TapinRepository) SavePlatformTapin(ctx context.Context, shopID, token string) error {
	encrypted, err := r.tokenCipher.EncryptToken(token)
	if err != nil {
		return err
	}
	var id int
	return r.db.QueryRowContext(ctx, `UPDATE platform_settings SET tapin_platform_shop_id=$1,tapin_platform_token=$2 WHERE id=1 RETURNING id`, shopID, encrypted).Scan(&id)
}

// ListBoxes returns the whole catalogue, inactive rows included
// (admin view), ordered for display.
func (r *TapinRepository) ListBoxes(ctx context.Context) ([]tapin.Box, error) {
	return r.queryBoxes(ctx, false)
}

// ListActiveBoxes returns only active boxes (supplier view + picks).
func (r *TapinRepository) ListActiveBoxes(ctx context.Context) ([]tapin.Box, error) {
	return r.queryBoxes(ctx, true)
}

func (r *TapinRepository) queryBoxes(ctx context.Context, activeOnly bool) ([]tapin.Box, error) {
	q := `SELECT id, title, length_cm, width_cm, height_cm, max_weight_grams, is_active, sort
	      FROM tapin_boxes`
	if activeOnly {
		q += ` WHERE is_active = TRUE`
	}
	q += ` ORDER BY sort ASC, id ASC`
	rows, err := r.db.QueryContext(ctx, q)
	if err != nil {
		return nil, fmt.Errorf("list tapin boxes: %w", err)
	}
	defer rows.Close()
	out := []tapin.Box{}
	for rows.Next() {
		var b tapin.Box
		var maxW sql.NullInt64
		if err := rows.Scan(&b.ID, &b.Title, &b.LengthCm, &b.WidthCm, &b.HeightCm, &maxW, &b.IsActive, &b.Sort); err != nil {
			return nil, fmt.Errorf("scan tapin box: %w", err)
		}
		if maxW.Valid {
			v := int(maxW.Int64)
			b.MaxWeightGrams = &v
		}
		out = append(out, b)
	}
	return out, rows.Err()
}

// ReplaceBoxes upserts the admin-edited catalogue in one transaction.
// Rows are keyed by id; boxes absent from the list are left untouched
// (deactivation is the removal path — a hard delete could orphan the
// tapin_box_id recorded on past shipments).
func (r *TapinRepository) ReplaceBoxes(ctx context.Context, boxes []tapin.Box) error {
	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	for _, b := range boxes {
		var maxW interface{}
		if b.MaxWeightGrams != nil {
			maxW = *b.MaxWeightGrams
		}
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO tapin_boxes (id, title, length_cm, width_cm, height_cm, max_weight_grams, is_active, sort, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW())
			ON CONFLICT (id) DO UPDATE SET
				title = EXCLUDED.title, length_cm = EXCLUDED.length_cm,
				width_cm = EXCLUDED.width_cm, height_cm = EXCLUDED.height_cm,
				max_weight_grams = EXCLUDED.max_weight_grams,
				is_active = EXCLUDED.is_active, sort = EXCLUDED.sort,
				updated_at = NOW()`,
			b.ID, b.Title, b.LengthCm, b.WidthCm, b.HeightCm, maxW, b.IsActive, b.Sort); err != nil {
			return fmt.Errorf("upsert tapin box %s: %w", b.ID, err)
		}
	}
	return tx.Commit()
}

// DefaultBoxID reads platform_settings.tapin_default_box_id, falling
// back to '4' (the owner's confirmed default) when unset.
func (r *TapinRepository) DefaultBoxID(ctx context.Context) string {
	var id sql.NullString
	if err := r.db.QueryRowContext(ctx,
		`SELECT tapin_default_box_id FROM platform_settings WHERE id = 1`).Scan(&id); err != nil {
		return "4"
	}
	if !id.Valid || strings.TrimSpace(id.String) == "" {
		return "4"
	}
	return strings.TrimSpace(id.String)
}

// PickBoxForParcel resolves the box for a parcel from the live
// catalogue: PickBox over active boxes; when the catalogue cannot
// produce a pick (empty catalogue / missing default), the platform
// default id itself is the answer, per the owner's box rule.
func (r *TapinRepository) PickBoxForParcel(ctx context.Context, lengthCm, widthCm, heightCm, weightGrams int) (tapin.Box, bool, error) {
	boxes, err := r.ListActiveBoxes(ctx)
	if err != nil {
		return tapin.Box{}, false, err
	}
	def := r.DefaultBoxID(ctx)
	pick, oversize, ok := tapin.PickBox(boxes, lengthCm, widthCm, heightCm, weightGrams, def)
	if !ok {
		return tapin.Box{ID: def, Title: "سایز ۴"}, false, nil
	}
	return pick, oversize, nil
}

// --- Supplier credentials + origin ---------------------------------

// SupplierTapinCredentials is a supplier's stored Tapin connection.
// Connected means BOTH fields are non-empty — the quote and
// registration paths treat a half-connection as not connected.
type SupplierTapinCredentials struct {
	SupplierID  string
	ShopID      string
	Token       string `json:"-"`
	WarehouseID string
}

func (c SupplierTapinCredentials) Connected() bool {
	return strings.TrimSpace(c.ShopID) != "" && strings.TrimSpace(c.Token) != ""
}

// GetSupplierCredentials loads the stored token + shop id. The token
// is for server-side upstream calls only. A stored "enc:v1:" token is
// decrypted with the attached cipher; a legacy plaintext token is
// returned as-is (the in-place migration has not re-encrypted it
// yet). Without a cipher, an encrypted value fails closed — it is
// never returned as a usable token.
func (r *TapinRepository) GetSupplierCredentials(ctx context.Context, supplierID string) (SupplierTapinCredentials, error) {
	var creds SupplierTapinCredentials
	creds.SupplierID = supplierID
	var shop, token sql.NullString
	err := r.db.QueryRowContext(ctx,
		`SELECT tapin_shop_id, tapin_token FROM suppliers WHERE id = $1`, supplierID).Scan(&shop, &token)
	if err == sql.ErrNoRows {
		return creds, nil
	}
	if err != nil {
		return creds, fmt.Errorf("load supplier tapin credentials: %w", err)
	}
	creds.ShopID = strings.TrimSpace(shop.String)
	creds.Token = strings.TrimSpace(token.String)
	if creds.Token == "" {
		return creds, nil
	}
	plain, _, err := r.decodeStoredToken(creds.Token)
	if err != nil {
		return creds, err
	}
	creds.Token = plain
	return creds, nil
}

// decodeStoredToken decodes one stored tapin_token value. With a
// cipher it decrypts "enc:v1:" values and passes legacy plaintext
// through; without a cipher it passes legacy plaintext through and
// fails closed on ciphertext.
func (r *TapinRepository) decodeStoredToken(stored string) (string, bool, error) {
	if !strings.HasPrefix(stored, tapin.TokenCipherPrefix) {
		return stored, false, nil
	}
	if r.tokenCipher == nil {
		return "", true, tapin.ErrTokenCipherNotConfigured
	}
	plain, encrypted, err := r.tokenCipher.DecodeStoredToken(stored)
	if err != nil {
		return "", true, fmt.Errorf("decrypt supplier tapin token: %w", err)
	}
	return plain, encrypted, nil
}

// ReencryptReport is the audited outcome of one in-place migration
// pass over suppliers.tapin_token. Counts only — no token material.
// FailedIDs are supplier ids whose rows could not be verified (left
// untouched for manual handling); they are safe to log.
type ReencryptReport struct {
	Examined         int
	Encrypted        int // legacy plaintext rows re-encrypted in place
	AlreadyEncrypted int // rows already "enc:v1:" and decryptable
	SkippedEmpty     int // NULL/blank tokens
	Failed           int
	FailedIDs        []string
}

// ReencryptSupplierTapinTokens encrypts every legacy-plaintext
// suppliers.tapin_token IN PLACE under the attached cipher (SEC-01,
// gate G-10). It is idempotent: rows already "enc:v1:" under the
// CURRENT key are left alone, and re-running it after a completed
// pass encrypts nothing. Rows encrypted under the PREVIOUS key (a
// rotation in progress) are re-encrypted under the current key —
// that is what makes a key rotation actually move the data.
//
// Per row, the new ciphertext is produced and decrypt-checked IN
// MEMORY before the UPDATE; the write is a compare-and-swap on the
// old value (a concurrent panel edit wins over the migration instead
// of being overwritten); the new value is then read back and
// decrypt-checked again. A row that fails any step is left exactly
// as it was and counted in Failed — the migration never drops,
// revokes, or loses a token, and it never blocks startup on a single
// bad row (the caller logs the report and continues; see cmd/server).
//
// A nil cipher is a hard error: the migration must never run without
// a key.
func (r *TapinRepository) ReencryptSupplierTapinTokens(ctx context.Context) (ReencryptReport, error) {
	var rep ReencryptReport
	if r.tokenCipher == nil {
		return rep, tapin.ErrTokenCipherNotConfigured
	}
	rows, err := r.db.QueryContext(ctx,
		`SELECT id, tapin_token FROM suppliers WHERE tapin_token IS NOT NULL`)
	if err != nil {
		return rep, fmt.Errorf("list supplier tapin tokens for re-encryption: %w", err)
	}
	type row struct{ id, token string }
	var pending []row
	for rows.Next() {
		var id string
		var tok sql.NullString
		if err := rows.Scan(&id, &tok); err != nil {
			rows.Close()
			return rep, fmt.Errorf("scan supplier tapin token: %w", err)
		}
		pending = append(pending, row{id, tok.String})
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return rep, fmt.Errorf("list supplier tapin tokens for re-encryption: %w", err)
	}
	rows.Close()

	for _, p := range pending {
		rep.Examined++
		stored := strings.TrimSpace(p.token)
		if stored == "" {
			rep.SkippedEmpty++
			continue
		}
		// Produce the desired stored value (enc) and the plaintext
		// it must decrypt to, then verify, then write.
		var enc, plain string
		if strings.HasPrefix(stored, tapin.TokenCipherPrefix) {
			// Already encrypted. If it decrypts under the current
			// key, leave it; if only under the previous key, the
			// rotation re-encrypts it under the current key.
			// Undecryptable under both keys is a failure (e.g. a
			// rotation that dropped the previous key too early).
			var err error
			plain, _, err = r.tokenCipher.DecodeStoredToken(stored)
			if err != nil {
				rep.Failed++
				rep.FailedIDs = append(rep.FailedIDs, p.id)
				continue
			}
			enc, err = r.tokenCipher.ReencryptToken(stored)
			if err != nil {
				rep.Failed++
				rep.FailedIDs = append(rep.FailedIDs, p.id)
				continue
			}
			if enc == stored {
				rep.AlreadyEncrypted++
				continue
			}
		} else {
			// Legacy plaintext: encrypt + decrypt-check in memory.
			plain = stored
			var err error
			enc, err = r.tokenCipher.EncryptToken(stored)
			if err != nil {
				rep.Failed++
				rep.FailedIDs = append(rep.FailedIDs, p.id)
				continue
			}
			if dec, err := r.tokenCipher.DecryptToken(enc); err != nil || dec != stored {
				rep.Failed++
				rep.FailedIDs = append(rep.FailedIDs, p.id)
				continue
			}
		}
		// Compare-and-swap: only overwrite the exact value we read.
		res, err := r.db.ExecContext(ctx,
			`UPDATE suppliers SET tapin_token = $2 WHERE id = $1 AND tapin_token = $3`,
			p.id, enc, p.token)
		if err != nil {
			rep.Failed++
			rep.FailedIDs = append(rep.FailedIDs, p.id)
			continue
		}
		n, err := res.RowsAffected()
		if err != nil || n != 1 {
			// Concurrently changed (or vanished): leave it for the
			// next pass; never overwrite a newer value.
			rep.Failed++
			rep.FailedIDs = append(rep.FailedIDs, p.id)
			continue
		}
		// Read back and decrypt-check the stored value.
		var back sql.NullString
		if err := r.db.QueryRowContext(ctx,
			`SELECT tapin_token FROM suppliers WHERE id = $1`, p.id).Scan(&back); err != nil {
			rep.Failed++
			rep.FailedIDs = append(rep.FailedIDs, p.id)
			continue
		}
		if dec, _, err := r.tokenCipher.DecodeStoredToken(strings.TrimSpace(back.String)); err != nil || dec != plain {
			rep.Failed++
			rep.FailedIDs = append(rep.FailedIDs, p.id)
			continue
		}
		rep.Encrypted++
	}
	return rep, nil
}

// SupplierOriginWarehouse is the geo identity of a supplier's own
// warehouse: the Tapin province/city ids the warehouse was mapped to
// (supplier_warehouses.tapin_province_id / tapin_city_id, migration
// 202610240001). Zero ids mean "not mapped".
type SupplierOriginWarehouse struct {
	ID              string
	Name            string
	TapinProvinceID int
	TapinCityID     int
}

// GetSupplierWarehouseGeo resolves one recorded pickup location.
func (r *TapinRepository) GetSupplierWarehouseGeo(ctx context.Context, warehouseID string) (*SupplierOriginWarehouse, error) {
	return r.readSupplierWarehouseGeo(ctx, `WHERE id=$1`, warehouseID)
}

// GetSupplierDefaultWarehouseGeo prefers the selected default, falling back
// to the oldest active warehouse for suppliers without a preference.
func (r *TapinRepository) GetSupplierDefaultWarehouseGeo(ctx context.Context, supplierID string) (*SupplierOriginWarehouse, error) {
	return r.readSupplierWarehouseGeo(ctx, `WHERE supplier_id=$1 AND is_active
		ORDER BY is_default DESC, created_at, id LIMIT 1`, supplierID)
}

func (r *TapinRepository) readSupplierWarehouseGeo(ctx context.Context, where, id string) (*SupplierOriginWarehouse, error) {
	var w SupplierOriginWarehouse
	var province, city string
	err := r.db.QueryRowContext(ctx, `SELECT id, COALESCE(name, ''), COALESCE(tapin_province_id, 0),
		COALESCE(tapin_city_id, 0), COALESCE(province_name, ''), COALESCE(city_name, '')
		FROM supplier_warehouses `+where, id).Scan(&w.ID, &w.Name, &w.TapinProvinceID, &w.TapinCityID, &province, &city)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load supplier warehouse geo: %w", err)
	}
	if (w.TapinProvinceID <= 0 || w.TapinCityID <= 0) && province != "" && city != "" {
		pid, cid, matched, err := r.ResolveDestinationGeo(ctx, province, city)
		if err != nil {
			return nil, err
		}
		if matched && (w.TapinProvinceID == 0 || w.TapinProvinceID == pid) && (w.TapinCityID == 0 || w.TapinCityID == cid) {
			w.TapinProvinceID, w.TapinCityID = pid, cid
		}
	}
	return &w, nil
}

// --- Destination geo resolution ------------------------------------

// geoTreeNode is one province node of the tapin_geo_snapshots 'tree'
// payload: [{code, title, cities: [{code, title}]}] — the shape the
// geo handlers document in customer_handlers.go.
type geoTreeNode struct {
	Code   json.RawMessage   `json:"code"`
	Title  string            `json:"title"`
	Name   string            `json:"name"`
	Cities []geoTreeCityNode `json:"cities"`
}

type geoTreeCityNode struct {
	Code  json.RawMessage `json:"code"`
	Title string          `json:"title"`
	Name  string          `json:"name"`
}

func geoCodeInt(raw json.RawMessage) (int, bool) {
	if len(raw) == 0 {
		return 0, false
	}
	var n int
	if err := json.Unmarshal(raw, &n); err == nil {
		return n, true
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		if v, err := strconv.Atoi(strings.TrimSpace(s)); err == nil {
			return v, true
		}
	}
	var f float64
	if err := json.Unmarshal(raw, &f); err == nil {
		return int(f), true
	}
	return 0, false
}

func geoNodeName(title, name string) string {
	if strings.TrimSpace(title) != "" {
		return strings.TrimSpace(title)
	}
	return strings.TrimSpace(name)
}

// ResolveDestinationGeo maps destination province/city NAMES to
// Tapin geo ids using the platform's stored Tapin geography
// (tapin_geo_snapshots 'tree'). Returns ok=false when the snapshot
// is absent or either name is unmatched — the caller decides what an
// unmapped destination means (the quote path fails closed for
// Tapin-connected legs; it never guesses a code).
func (r *TapinRepository) ResolveDestinationGeo(ctx context.Context, provinceName, cityName string) (provinceID, cityID int, ok bool, err error) {
	var payload []byte
	qerr := r.db.QueryRowContext(ctx,
		`SELECT payload FROM tapin_geo_snapshots WHERE kind = 'tree'`).Scan(&payload)
	if qerr == sql.ErrNoRows {
		return 0, 0, false, nil
	}
	if qerr != nil {
		return 0, 0, false, fmt.Errorf("load tapin geo snapshot: %w", qerr)
	}
	var nodes []geoTreeNode
	if uerr := json.Unmarshal(payload, &nodes); uerr != nil {
		return 0, 0, false, nil
	}
	return matchTapinDestination(nodes, provinceName, cityName)
}

// The checkout picker displays Persian letters, while the Tapin snapshot
// mixes Persian and Arabic forms. Preserve suffixes: they distinguish cities.
var tapinGeoLetters = strings.NewReplacer("ي", "ی", "ى", "ی", "ك", "ک", "\u200c", " ")

func tapinGeoKey(name string) string {
	return strings.Join(strings.Fields(tapinGeoLetters.Replace(name)), "")
}

func matchTapinDestination(nodes []geoTreeNode, province, city string) (int, int, bool, error) {
	province, city = tapinGeoKey(province), tapinGeoKey(city)
	if province == "" || city == "" {
		return 0, 0, false, nil
	}
	var match *geoTreeNode
	for i := range nodes {
		if tapinGeoKey(geoNodeName(nodes[i].Title, nodes[i].Name)) != province {
			continue
		}
		if match != nil {
			return 0, 0, false, nil
		}
		match = &nodes[i]
	}
	if match == nil {
		return 0, 0, false, nil
	}
	pid, ok := geoCodeInt(match.Code)
	if !ok || pid <= 0 {
		return 0, 0, false, nil
	}
	// Older saved addresses dropped everything after the first hyphen.
	// Use a short name only when unique within the selected province.
	var exact, legacy *geoTreeCityNode
	var ambiguous bool
	for i := range match.Cities {
		c := &match.Cities[i]
		name := tapinGeoKey(geoNodeName(c.Title, c.Name))
		if name == city {
			if exact != nil {
				return 0, 0, false, nil
			}
			exact = c
		} else if prefix, _, suffix := strings.Cut(name, "-"); suffix && prefix == city {
			ambiguous = legacy != nil
			legacy = c
		}
	}
	if exact == nil && !ambiguous {
		exact = legacy
	}
	if exact == nil {
		return 0, 0, false, nil
	}
	cid, ok := geoCodeInt(exact.Code)
	if !ok || cid <= 0 {
		return 0, 0, false, nil
	}
	return pid, cid, true, nil
}

// --- Shipment registration state -----------------------------------

// ShipmentTapinState is the Tapin-relevant slice of a supplier
// shipment row, used by the registration idempotency guard and the
// label lookup.
type ShipmentTapinState struct {
	PickupWarehouseID      string
	ID                     string
	Status                 string
	Carrier                string
	TrackingNumber         string
	TapinService           string
	TapinBoxID             string
	TapinRegisterAttempted bool
	PackagingLengthMM      int
	PackagingWidthMM       int
	PackagingHeightMM      int
}

const tapinStateColumns = `id, status, carrier, tracking_number, tapin_service, tapin_box_id,
	tapin_register_attempted_at, packaging_length_mm, packaging_width_mm, packaging_height_mm`

func scanTapinState(row interface {
	Scan(dest ...interface{}) error
}) (*ShipmentTapinState, error) {
	var s ShipmentTapinState
	var carrier, tracking, service, box sql.NullString
	var attempted sql.NullTime
	var pl, pw, ph sql.NullInt64
	err := row.Scan(&s.ID, &s.Status, &carrier, &tracking, &service, &box, &attempted, &pl, &pw, &ph, &s.PickupWarehouseID)
	if err == sql.ErrNoRows {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("load shipment tapin state: %w", err)
	}
	s.Carrier = carrier.String
	s.TrackingNumber = tracking.String
	s.TapinService = service.String
	s.TapinBoxID = box.String
	s.TapinRegisterAttempted = attempted.Valid
	s.PackagingLengthMM = int(pl.Int64)
	s.PackagingWidthMM = int(pw.Int64)
	s.PackagingHeightMM = int(ph.Int64)
	return &s, nil
}

// An order-only request is safe solely when it identifies a single parcel.
func (r *TapinRepository) GetShipmentTapinState(ctx context.Context, supplierID, orderID string, selected ...string) (*ShipmentTapinState, error) {
	var id string
	if len(selected) > 0 {
		id = selected[0]
	}
	row := r.db.QueryRowContext(ctx, `
        SELECT `+tapinStateColumns+`, COALESCE(supplier_warehouse_id,'')
        FROM supplier_shipments s WHERE order_id=$1 AND supplier_id=$2
          AND (id=$3 OR ($3='' AND NOT EXISTS (
             SELECT 1 FROM supplier_shipments sibling WHERE sibling.order_id=$1
             AND sibling.supplier_id=$2 AND sibling.id<>s.id)))`, orderID, supplierID, id)
	return scanTapinState(row)
}

type ShipmentTapinLabelInfo struct {
	Service, Carrier, TrackingNumber, ShopID, ProviderOrderID, WarehouseID string
	Registered, OrderCancelled                                             bool
}

func (r *TapinRepository) GetShipmentTapinLabelInfo(ctx context.Context, supplierID, shipmentID string) (ShipmentTapinLabelInfo, error) {
	var info ShipmentTapinLabelInfo
	err := r.db.QueryRowContext(ctx, `SELECT COALESCE(s.tapin_service,''), COALESCE(s.carrier,''), COALESCE(s.tracking_number,''),
		COALESCE(s.tapin_register_attempt->>'shopId',''), COALESCE(s.tapin_register_attempt->>'providerOrderId',''), COALESCE(s.tapin_register_attempt->>'warehouseId',''), s.tapin_registered_at IS NOT NULL,
		COALESCE(s.status='cancelled',FALSE) OR COALESCE(o.status='cancelled',FALSE)
		FROM supplier_shipments s JOIN orders o ON o.id=s.order_id
		WHERE s.id=$1 AND s.supplier_id=$2`, shipmentID, supplierID).Scan(
		&info.Service, &info.Carrier, &info.TrackingNumber, &info.ShopID, &info.ProviderOrderID, &info.WarehouseID, &info.Registered, &info.OrderCancelled)
	return info, err
}

type TapinRegisterAttempt struct {
	WarehouseID     string `json:"warehouseId,omitempty"`
	ShopID          string `json:"shopId"`
	Reference       string `json:"reference"`
	BoxID           string `json:"boxId"`
	PrepareOnly     bool   `json:"prepareOnly"`
	Service         string `json:"service,omitempty"`
	ProviderOrderID string `json:"providerOrderId,omitempty"`
}

func (r *TapinRepository) GetTapinRegisterAttempt(ctx context.Context, supplierID, shipmentID string) (*TapinRegisterAttempt, error) {
	var data []byte
	err := r.db.QueryRowContext(ctx, `SELECT tapin_register_attempt FROM supplier_shipments
		WHERE id=$1 AND supplier_id=$2 AND tapin_register_attempted_at IS NOT NULL`, shipmentID, supplierID).Scan(&data)
	if err == sql.ErrNoRows || (err == nil && len(data) == 0) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var attempt TapinRegisterAttempt
	if err := json.Unmarshal(data, &attempt); err != nil {
		return nil, fmt.Errorf("decode tapin register attempt: %w", err)
	}
	return &attempt, nil
}

// Persist the shop and exact reference before calling the provider. Tokens are
// read from the shop configuration and never written to a shipment.
func (r *TapinRepository) MarkTapinRegisterAttempted(ctx context.Context, shipmentID string, attempt TapinRegisterAttempt) error {
	data, err := json.Marshal(attempt)
	if err != nil {
		return err
	}
	result, err := r.db.ExecContext(ctx, `UPDATE supplier_shipments
		SET tapin_register_attempted_at=NOW(),tapin_register_attempt=$2::jsonb,updated_at=NOW()
		WHERE id=$1 AND tapin_register_attempted_at IS NULL AND tapin_registered_at IS NULL
		AND status IN ('pending','processing') AND COALESCE(tracking_number,'')=''`, shipmentID, string(data))
	if err != nil {
		return fmt.Errorf("claim tapin register attempt: %w", err)
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n != 1 {
		return ErrTapinAttemptConflict
	}
	return nil
}

// ClearTapinRegisterAttempted clears the guard after a DEFINITE
// upstream rejection or a proven pre-send admission rejection. Only the
// successful exclusive claim owner may call this; never clear an uncertain send.
// An envelope answer proves nothing was
// registered, so a retry is safe).
func (r *TapinRepository) ClearTapinRegisterAttempted(ctx context.Context, shipmentID string) error {
	_, err := r.db.ExecContext(ctx,
		`UPDATE supplier_shipments SET tapin_register_attempted_at = NULL, tapin_register_attempt = NULL, updated_at = NOW() WHERE id = $1 AND tapin_registered_at IS NULL AND status IN ('pending','processing') AND COALESCE(tracking_number,'')=''`, shipmentID)
	if err != nil {
		return fmt.Errorf("clear tapin register attempt: %w", err)
	}
	return nil
}

// RecordTapinRegistration persists a successful registration's
// metadata and clears the unknown-outcome guard.
func (r *TapinRepository) RecordTapinRegistration(ctx context.Context, shipmentID, service, boxID string, upstreamStatus int) error {
	return recordTapinRegistration(ctx, r.db, shipmentID, service, boxID, upstreamStatus, "")
}

func recordTapinRegistration(ctx context.Context, writer interface {
	ExecContext(context.Context, string, ...any) (sql.Result, error)
}, shipmentID, service, boxID string, upstreamStatus int, providerOrderID string) error {
	_, err := writer.ExecContext(ctx, `
		UPDATE supplier_shipments
		SET tapin_service = $2, tapin_box_id = $3, tapin_registered_at = NOW(),
		    tapin_last_status = $4, tapin_register_attempted_at = NULL,
		    tapin_register_attempt = CASE WHEN NULLIF($5,'') IS NULL THEN tapin_register_attempt
		      ELSE COALESCE(tapin_register_attempt, '{}'::jsonb) || jsonb_build_object('providerOrderId', $5)
		    END,
		    updated_at = NOW()
		WHERE id = $1`, shipmentID, service, boxID, strconv.Itoa(upstreamStatus), providerOrderID)
	if err != nil {
		return fmt.Errorf("record tapin registration: %w", err)
	}
	return nil
}

// --- Registration inputs -------------------------------------------

// SupplierOrderLine is one of the caller's own order lines, with the
// catalog facts the registration payload needs.
type SupplierOrderLine struct {
	OrderItemID       string
	ProductID         string
	Title             string
	VariantID         string
	VariantName       string
	VariantSPNC       string
	Quantity          int
	FinalUnitPrice    int64 // Toman, as charged on the order
	WeightGrams       int   // 0 = unrecorded; caller applies the 500g fallback
	OriginWarehouseID string
}

// ListSupplierOrderLines returns the order lines belonging to the
// supplier (products are supplier-owned), in stable order.
func (r *TapinRepository) ListSupplierOrderLines(ctx context.Context, orderID, supplierID, pickup string) ([]SupplierOrderLine, error) {
	rows, err := r.db.QueryContext(ctx, `
		SELECT oi.product_id, COALESCE(p.title, ''), x.quantity, oi.final_unit_price,
		       COALESCE(v.weight_grams, p.weight_grams, 0), COALESCE(x.supplier_warehouse_id, ''),
		       oi.id::text, COALESCE(oi.variant_id::text,''), COALESCE(oi.variant_name,''), COALESCE(oi.variant_spnc,'')
		FROM order_items oi
		JOIN products p ON p.id = oi.product_id
		LEFT JOIN product_variants v ON v.id = oi.variant_id AND v.product_id = oi.product_id
		JOIN order_item_origins x ON x.order_item_id=oi.id AND x.origin_type='supplier' AND x.supplier_id=$2
		WHERE oi.order_id = $1 AND ($3='' OR x.supplier_warehouse_id=$3)
        ORDER BY oi.id,x.leg_index ASC`, orderID, supplierID, pickup)
	if err != nil {
		return nil, fmt.Errorf("list supplier order lines: %w", err)
	}
	defer rows.Close()
	out := []SupplierOrderLine{}
	for rows.Next() {
		var l SupplierOrderLine
		if err := rows.Scan(&l.ProductID, &l.Title, &l.Quantity, &l.FinalUnitPrice, &l.WeightGrams, &l.OriginWarehouseID, &l.OrderItemID, &l.VariantID, &l.VariantName, &l.VariantSPNC); err != nil {
			return nil, fmt.Errorf("scan supplier order line: %w", err)
		}
		out = append(out, l)
	}
	return out, rows.Err()
}
