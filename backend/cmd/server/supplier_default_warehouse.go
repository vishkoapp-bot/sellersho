package main

import (
	"database/sql"
	"errors"
	"net/http"
)

func (h *SupplierHandlers) HandleSetSupplierDefaultWarehouse(w http.ResponseWriter, r *http.Request, id string) {
	supplierID, ok := supplierLiveParitySupplierID(w, r, h)
	if !ok {
		return
	}
	err := h.supplierRepo.SetSupplierDefaultWarehouse(r.Context(), supplierID, id)
	if errors.Is(err, sql.ErrNoRows) {
		t01WriteJSON(w, http.StatusNotFound, map[string]string{"error": "انبار فعال پیدا نشد."})
		return
	}
	if err != nil {
		writeInternalError(w, err)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *SupplierHandlers) HandleSupplierOriginWarehouseOptions(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		writeMethodNotAllowed(w)
		return
	}
	supplierID, ok := supplierLiveParitySupplierID(w, r, h)
	if !ok {
		return
	}
	warehouses, err := h.supplierRepo.ListSupplierWarehouses(r.Context(), supplierID)
	if err != nil {
		writeInternalError(w, err)
		return
	}
	type warehouseOption struct {
		ID        string `json:"id"`
		Name      string `json:"name"`
		City      string `json:"cityName"`
		IsDefault bool   `json:"isDefault"`
	}
	options := []warehouseOption{}
	for _, warehouse := range warehouses {
		if warehouse.IsActive {
			options = append(options, warehouseOption{warehouse.ID, warehouse.Name, warehouse.CityName, warehouse.IsDefault})
		}
	}
	t01WriteJSON(w, http.StatusOK, options)
}
