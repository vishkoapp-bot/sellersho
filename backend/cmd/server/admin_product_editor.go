package main

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/drup/platform/internal/repository"
	"github.com/lib/pq"
)

const adminEditorPrefix = "/api/v1/admin/product-editor/"

func (h *SupplierHandlers) adminProductEditor(uploadDir string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "private, no-store")
		actor := callerUserID(r)
		if !canPublishProduct(r) || actor == "" {
			http.Error(w, "Forbidden", 403)
			return
		}
		id, action, _ := strings.Cut(strings.TrimPrefix(r.URL.Path, adminEditorPrefix), "/")
		if id == "" || id == "." || id == ".." {
			http.NotFound(w, r)
			return
		}
		if action == "image" && r.Method == "POST" {
			HandleProductImageUpload(w, r, uploadDir)
			return
		}
		if action != "" {
			http.NotFound(w, r)
			return
		}
		ctx := r.Context()
		switch r.Method {
		case "GET":
			s, err := h.supplierRepo.ReadAdminProduct(ctx, id)
			if err != nil {
				writeAmendmentError(w, err)
				return
			}
			options := []map[string]any{}
			if s.SupplierID() != "" {
				warehouses, err := h.supplierRepo.ListSupplierWarehouses(ctx, s.SupplierID())
				if err != nil {
					writeAmendmentError(w, err)
					return
				}
				for _, v := range warehouses {
					if v.IsActive {
						options = append(options, map[string]any{"id": v.ID, "name": v.Name, "cityName": v.CityName, "isDefault": v.IsDefault})
					}
				}
			}
			warranties, err := h.supplierRepo.GetWarrantyProperties(ctx)
			if err != nil {
				writeAmendmentError(w, err)
				return
			}
			t01WriteJSON(w, 200, map[string]any{"snapshot": s, "warehouses": options, "warranties": warranties})
		case "PUT":
			var body struct {
				Version string            `json:"version"`
				Edits   []json.RawMessage `json:"edits"`
				Active  *bool             `json:"isActive"`
			}
			dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2<<20))
			dec.DisallowUnknownFields()
			if dec.Decode(&body) != nil || body.Version == "" {
				writeAmendmentError(w, repository.ErrInvalidProductDetails)
				return
			}
			a := repository.ProductAmendment{Actor: actor, Product: id, Operation: "revision", Method: "PUT"}
			if len(body.Edits) > 0 {
				a.Changes, _ = json.Marshal(map[string]any{"edits": body.Edits})
			}
			err := h.supplierRepo.SaveAdminProduct(ctx, a, body.Version, body.Active, func(ctx context.Context, supplier string, part repository.ProductAmendment) error {
				return h.applySingleChange(ctx, supplier, part, actor)
			})
			var pg *pq.Error
			if errors.Is(err, repository.ErrProductEditConflict) || errors.As(err, &pg) && pg.Code == "40001" {
				t01WriteJSON(w, 409, map[string]string{"error": repository.ErrProductEditConflict.Error()})
				return
			}
			if err != nil {
				writeAmendmentError(w, err)
				return
			}
			t01WriteJSON(w, 200, map[string]any{"id": id, "saved": true})
		default:
			writeMethodNotAllowed(w)
		}
	}
}
