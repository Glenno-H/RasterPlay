FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates python3 python3-venv \
    && python3 -m venv /opt/rasterplay-python \
    && /opt/rasterplay-python/bin/pip install --no-cache-dir py7zr==1.1.4 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /opt/rasterplay
COPY *.mjs LICENSE THIRD_PARTY.md ./
COPY app/ app/
COPY tools/install-runtime.py tools/install-cores.py tools/runtime.sha256 tools/extra.sha256 tools/
COPY tools/update-release.mjs tools/
COPY vendor/RVMPlayer-LICENSE.txt vendor/
COPY demo/*.BAS demo/make_disk.py demo/
RUN python3 demo/make_disk.py

ENV REPLAY_BIND=0.0.0.0 \
    REPLAY_RUNTIME_ROOT=/runtime \
    REPLAY_INSTALL_PYTHON=/opt/rasterplay-python/bin/python \
    PYTHONDONTWRITEBYTECODE=1 \
    PORT=5173
USER node
EXPOSE 5173
CMD ["node", "serve.mjs"]
