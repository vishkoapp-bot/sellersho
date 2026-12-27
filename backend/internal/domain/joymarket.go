package domain

import "strings"

// Only the approved import batch is supplied to order. Future imports,
// other owners and supplier-direct stock keep normal physical admission.
func (p Product) JoyMarketOnDemand(v ProductVariant) bool {
	return p.SpnNumber != nil && *p.SpnNumber >= 10031634 && *p.SpnNumber <= 10031990 &&
		strings.HasPrefix(p.ID, "jm-") && p.Slug == "joymarket-"+p.ID[3:] &&
		(p.SupplierID == "" || p.SupplierID == "sup-joymarket") && p.FulfillmentMethod == "warehouse" &&
		p.IsActive && p.SupplierBaseCost > 0 && v.IsActive && v.InventoryMode == "tracked" &&
		v.SupplierBaseCost != nil && *v.SupplierBaseCost > 0
}
