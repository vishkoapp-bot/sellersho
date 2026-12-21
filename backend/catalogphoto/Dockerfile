FROM public.ecr.aws/docker/library/python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 OPENBLAS_NUM_THREADS=1 OMP_NUM_THREADS=1
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --require-hashes --only-binary=:all: -r requirements.txt

# U2-Netp (Apache-2.0), ONNX export from rembg. The model is used offline.
RUN python -c "from hashlib import sha256; from pathlib import Path; from urllib.request import urlopen; data = urlopen('https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx', timeout=30).read(5000000); assert sha256(data).hexdigest() == '309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8'; Path('u2netp.onnx').write_bytes(data)"
COPY worker.py .
RUN python worker.py --check

ENTRYPOINT ["python", "/app/worker.py"]
