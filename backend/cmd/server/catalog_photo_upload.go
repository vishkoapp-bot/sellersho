package main

import (
	"errors"
	"io"
	"mime/multipart"
	"os"
	"path/filepath"
)

func storeCatalogPhoto(uploadDir string, data []byte, upload *multipart.FileHeader) (string, error) {
	name, err := storeWebP(uploadDir, "", data)
	if err != nil {
		return "", err
	}
	if root := os.Getenv("CATALOG_PHOTO_DIR"); root != "" {
		if err := queueCatalogPhoto(root, name, upload); err != nil {
			_ = os.Remove(filepath.Join(uploadDir, name))
			return "", err
		}
	}
	return name, nil
}

func queueCatalogPhoto(root, name string, upload *multipart.FileHeader) error {
	pending := filepath.Join(root, "pending")
	originals := filepath.Join(root, "originals")
	if err := os.MkdirAll(pending, 0700); err != nil {
		return err
	}
	if err := os.MkdirAll(originals, 0700); err != nil {
		return err
	}
	src, err := upload.Open()
	if err != nil {
		return err
	}
	defer src.Close()
	tmp, err := os.CreateTemp(originals, ".upload-")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	n, writeErr := io.Copy(tmp, io.LimitReader(src, maxUploadBytes+1))
	if err := errors.Join(writeErr, tmp.Close()); err != nil {
		return err
	}
	if n != upload.Size || n > maxUploadBytes {
		return errInvalidUpload
	}
	original := filepath.Join(originals, name)
	if err := os.Rename(tmp.Name(), original); err != nil {
		return err
	}
	if err := os.Link(original, filepath.Join(pending, name)); err != nil {
		_ = os.Remove(original)
		return err
	}
	return nil
}

func removeCatalogPhoto(uploadDir, name string) {
	if root := os.Getenv("CATALOG_PHOTO_DIR"); root != "" {
		_ = os.Remove(filepath.Join(root, "pending", name))
		_ = os.Remove(filepath.Join(root, "originals", name))
		_ = os.Remove(filepath.Join(filepath.Dir(uploadDir), "catalog-display", name+".webp"))
	}
	_ = os.Remove(filepath.Join(uploadDir, name))
}
