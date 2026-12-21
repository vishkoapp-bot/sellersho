import argparse
import io
import logging
import os
from pathlib import Path
import re
import tempfile
import time
import warnings

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageCms, ImageOps


BACKGROUND = (242, 242, 242)
MAX_EDGE = 1920
Image.MAX_IMAGE_PIXELS = 16_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)
UPLOAD_NAME = re.compile(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.webp")
HEARTBEAT = Path("/tmp/catalog-photo-heartbeat")
logger = logging.getLogger("catalog-photos")


def load_model(path):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 1
    options.inter_op_num_threads = 1
    options.enable_cpu_mem_arena = False
    options.enable_mem_pattern = False
    return ort.InferenceSession(str(path), sess_options=options, providers=["CPUExecutionProvider"])


def foreground_mask(image, model):
    sample = np.asarray(image.resize((320, 320), Image.Resampling.LANCZOS), dtype=np.float32)
    sample /= max(float(sample.max()), 1)
    sample -= np.array((0.485, 0.456, 0.406), dtype=np.float32)
    sample /= np.array((0.229, 0.224, 0.225), dtype=np.float32)
    batch = np.ascontiguousarray(sample.transpose((2, 0, 1))[None])
    mask = model.run([model.get_outputs()[0].name], {model.get_inputs()[0].name: batch})[0][0, 0]
    minimum, maximum = float(mask.min()), float(mask.max())
    if not np.isfinite(mask).all() or maximum - minimum < 0.05:
        return None
    mask = Image.fromarray(((mask - minimum) * (255 / (maximum - minimum))).clip(0, 255).astype("uint8"))
    mask = mask.resize(image.size, Image.Resampling.LANCZOS)
    mask = mask.point([0 if x < 12 else 255 if x > 243 else x for x in range(256)])
    bins = mask.histogram()
    area = image.width * image.height
    foreground = sum(bins[128:])
    perimeter = (mask.crop((0, 0, image.width, 1)), mask.crop((0, image.height - 1, image.width, image.height)),
                 mask.crop((0, 0, 1, image.height)), mask.crop((image.width - 1, 0, image.width, image.height)))
    edge_coverage = sum(sum(edge.histogram()[128:]) for edge in perimeter) / (2 * (image.width + image.height))
    if not 0.008 <= foreground / area <= 0.99 or sum(bins[230:]) < foreground * 0.65 or edge_coverage > 0.18:
        return None
    return mask


def display_photo(source, model):
    with Image.open(source, formats=("JPEG", "PNG", "WEBP")) as raw:
        ImageOps.exif_transpose(raw, in_place=True)
        upright = raw
        upright.thumbnail((MAX_EDGE, MAX_EDGE), Image.Resampling.LANCZOS)
        alpha = upright.convert("RGBA").getchannel("A")
        image = upright.convert("RGB")
        if profile := upright.info.get("icc_profile"):
            try:
                # Keep the converted preview in the default web color space.
                profile_source = upright if upright.mode in ("RGB", "CMYK", "LAB") else image
                image = ImageCms.profileToProfile(
                    profile_source, io.BytesIO(profile), ImageCms.createProfile("sRGB"), outputMode="RGB"
                )
            except ImageCms.PyCMSError:
                pass

    canvas = Image.new("RGB", image.size, BACKGROUND)
    if alpha.getextrema()[0] < 255:
        canvas.paste(image, mask=alpha)
        return canvas, "transparent"
    if mask := foreground_mask(image, model):
        canvas.paste(image, mask=mask)
        return canvas, "segmented"

    # A full-frame photo can contain several meaningful objects. Preserve
    # the complete composition when the foreground is ambiguous.
    size = (max(1, round(image.width * 0.92)), max(1, round(image.height * 0.92)))
    frame = image.resize(size, Image.Resampling.LANCZOS)
    canvas.paste(frame, ((image.width - frame.width) // 2, (image.height - frame.height) // 2))
    return canvas, "framed"


def finish_photo(source, output, model):
    target = output / (source.name + ".webp")
    if target.is_file():
        source.unlink(missing_ok=True)
        return "already-ready"
    image, mode = display_photo(source, model)
    with tempfile.NamedTemporaryFile(dir=output, prefix=".photo-", delete=False) as tmp:
        temporary = Path(tmp.name)
    try:
        image.save(temporary, format="WEBP", quality=91, method=5)
        temporary.chmod(0o644)
        temporary.replace(target)
        try:
            source.unlink()
        except FileNotFoundError:
            # The upload may have been rejected while the image was running.
            target.unlink(missing_ok=True)
            return "withdrawn"
    finally:
        temporary.unlink(missing_ok=True)
    return mode


def run_worker(pending, output, model, once):
    pending.mkdir(parents=True, exist_ok=True, mode=0o700)
    output.mkdir(parents=True, exist_ok=True)
    for partial in output.glob(".photo-*"):
        partial.unlink(missing_ok=True)
    retry_after = {}
    while True:
        HEARTBEAT.touch()
        failed = False
        jobs = sorted(path for path in pending.iterdir() if UPLOAD_NAME.fullmatch(path.name))
        retry_after = {job: retry_after[job] for job in jobs if job in retry_after}
        for job in jobs:
            if retry_after.get(job, 0) > time.monotonic():
                continue
            try:
                logger.info("Catalog image %s", finish_photo(job, output, model))
            except FileNotFoundError:
                continue
            except (OSError, ValueError, RuntimeError) as error:
                logger.warning("Catalog image will be retried (%s)", type(error).__name__)
                retry_after[job] = time.monotonic() + 60
                failed = True
            finally:
                HEARTBEAT.touch()
        if once:
            return int(failed)
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", default=Path(__file__).with_name("u2netp.onnx"), type=Path)
    parser.add_argument("--pending", default=Path("/catalog/pending"), type=Path)
    parser.add_argument("--output", default=Path("/uploads/catalog-display"), type=Path)
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--healthy", action="store_true")
    args = parser.parse_args()
    if args.healthy:
        return int(not HEARTBEAT.exists() or time.time() - HEARTBEAT.stat().st_mtime > 45)
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    model = load_model(args.model)
    if args.check:
        foreground_mask(Image.new("RGB", (320, 320), BACKGROUND), model)
        return 0
    return run_worker(args.pending, args.output, model, args.once)


if __name__ == "__main__":
    raise SystemExit(main())
