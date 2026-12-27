package domain

// ShippingParcel is a checkout snapshot. No credentials or address data.
type ShippingParcel struct {
	Service   string `json:"service"`
	BoxID     string `json:"boxId"`
	Length    int    `json:"lengthCm"`
	Width     int    `json:"widthCm"`
	Height    int    `json:"heightCm"`
	Weight    int    `json:"weightGrams"`
	Packaging int    `json:"packagingGrams"`
	Fare      int64  `json:"fare"`
	Count     int    `json:"count"`
}

type ShippingPlan struct {
	Origin          string         `json:"origin"`
	Supplier        string         `json:"supplier,omitempty"`
	Parcel          ShippingParcel `json:"parcel"`
	Items           []ParcelItem   `json:"items"`
	ShopFingerprint string         `json:"shopFingerprint"`
}
type ParcelItem struct {
	Product  string `json:"product"`
	Variant  string `json:"variant"`
	Quantity int    `json:"quantity"`
	Weight   int    `json:"weight"`
	Value    int64  `json:"value"`
}
