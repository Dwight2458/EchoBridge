# syntax=docker/dockerfile:1

FROM ghcr.io/astral-sh/uv:0.11.24 AS uv
FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

COPY --from=uv /uv /uvx /bin/
COPY pyproject.toml uv.lock ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv sync --frozen --no-dev --no-install-project

RUN groupadd --system --gid 10001 echobridge \
    && useradd --system --uid 10001 --gid echobridge --home-dir /app echobridge

COPY --chown=echobridge:echobridge backend/echobridge ./backend/echobridge

USER echobridge

EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
    CMD ["python", "-c", "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/ready', timeout=3)"]

CMD ["uvicorn", "echobridge.app:app", "--app-dir", "backend", "--host", "0.0.0.0", "--port", "8765"]
