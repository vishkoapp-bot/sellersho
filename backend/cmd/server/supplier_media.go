package main

import (
	"regexp"
	"strings"

	"github.com/drup/platform/internal/contentpolicy"
)

var correctedImageField = regexp.MustCompile(`^/(?:variants/[0-9]+/)?(imageUrls|image_urls|images|imageUrl|image_url|image)(?:/([0-9]+))?$`)

// Validate new image values at the request boundary. Previously imported
// catalog media can still be displayed and approved without being re-uploaded.
func validProposalMedia(data map[string]any) bool {
	for key, value := range data {
		if match := correctedImageField.FindStringSubmatch(key); match != nil {
			key = match[1]
			if match[2] != "" {
				key = "image"
			}
		}
		switch key {
		case "imageUrl", "image_url", "image":
			path, ok := value.(string)
			if !ok || (path != "" && !contentpolicy.UploadPath(path, "products")) {
				return false
			}
		case "images", "imageUrls", "image_urls":
			images, ok := value.([]any)
			if !ok || len(images) > 8 {
				return false
			}
			for _, image := range images {
				path, _ := image.(string)
				if !contentpolicy.UploadPath(path, "products") {
					return false
				}
			}
		case "variants", "/variants":
			variants, ok := value.([]any)
			if !ok && value != nil {
				return false
			}
			for _, raw := range variants {
				if variant, ok := raw.(map[string]any); !ok || !validProposalMedia(variant) {
					return false
				}
			}
		default:
			if strings.HasPrefix(key, "/variants/") {
				if variant, ok := value.(map[string]any); ok && !validProposalMedia(variant) {
					return false
				}
			}
		}
	}
	return true
}
