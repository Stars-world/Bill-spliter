ARG NODE_IMAGE=node:24-bookworm-slim
ARG PYTHON_IMAGE=python:3.12-slim-bookworm

FROM ${NODE_IMAGE} AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/index.html frontend/tsconfig.json frontend/vite.config.ts ./
COPY frontend/public/ ./public/
COPY frontend/src/ ./src/
RUN npm run build

FROM ${PYTHON_IMAGE} AS dependencies
COPY --from=ghcr.io/astral-sh/uv:0.10.12 /uv /usr/local/bin/uv
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --locked --no-dev --no-install-project --no-cache --no-python-downloads

FROM ${PYTHON_IMAGE}
LABEL org.opencontainers.image.title="Bill-spliter" \
    org.opencontainers.image.source="https://github.com/Stars-world/Bill-spliter"
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PATH="/app/.venv/bin:${PATH}"
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates ffmpeg \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 10001 splitbill \
    && useradd --uid 10001 --gid splitbill --no-create-home --shell /usr/sbin/nologin splitbill \
    && mkdir -p /app/config /app/data \
    && chown splitbill:splitbill /app/data
COPY --from=dependencies /app/.venv/ ./.venv/
COPY --from=frontend /build/dist/ ./frontend/dist/
COPY backend/*.py ./backend/
COPY backend/prompts/*.txt ./backend/prompts/
COPY server.py ./
USER splitbill
EXPOSE 8769
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8769/api/recognitions/active', timeout=3).close()"]
CMD ["python", "server.py", "--host", "0.0.0.0", "--port", "8769"]
