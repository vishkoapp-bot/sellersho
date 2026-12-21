# Catalog photo processing

The upload handlers retain the exact multipart file in the private
`catalog-originals/originals` mount. A hard link in `pending` survives worker
restarts without storing a second copy of the input. The public WebP stays
available while the worker produces an independent display image for
`?display=gray`. Only the worker's inbox and display directory are mounted
into its network-disabled container.

The worker composites the product's existing pixels onto `#f2f2f2`. It
respects source transparency and frames the complete photograph when an
opaque image cannot be separated confidently. The backup includes the
private originals in its encrypted uploads archive.

The default deployment manages the worker via `deploy.ps1`. For the root
development Compose installation, start the worker with
`docker compose -p sellersho-catalog-photos -f backend/catalogphoto/compose.yml up -d --build`.

The lightweight [U²-Netp model](https://github.com/xuebinqin/U-2-Net) is
licensed under Apache-2.0. The image build downloads the pinned
[ONNX export from rembg](https://github.com/danielgatis/rembg/releases/tag/v0.0.0)
and checks its SHA-256 before use.
