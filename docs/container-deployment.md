# EchoBridge container deployment

This deployment shape is intended for a private home server or an authenticated
beta environment. It packages the existing FastAPI/Gummy bridge without moving
the DashScope API key into the Chrome extension.

## Runtime shape

- One FastAPI/Uvicorn process per container.
- Runtime secrets injected from `.env.local`; secrets are excluded from the image.
- Non-root user, read-only root filesystem, all Linux capabilities dropped.
- Liveness at `/health` and configuration readiness at `/ready`.
- Host binding defaults to `127.0.0.1:8765`.

The single-process choice is intentional. Subtitle history and the current phrase
identifier are still held in process memory, so multiple workers would produce
inconsistent state. A later multi-tenant phase should move these into session-scoped
storage before adding replicas.

## First deployment

Install Docker Engine with the Compose plugin on the server, then run:

```bash
git clone <your-repository-url> EchoBridge
cd EchoBridge
cp .env.example .env.local
```

Edit `.env.local` and set at least:

```dotenv
DASHSCOPE_API_KEY=replace-with-the-real-key
```

Build and start:

```bash
docker compose up -d --build
docker compose ps
curl --fail http://127.0.0.1:8765/health
curl --fail http://127.0.0.1:8765/ready
```

The service should become `healthy`. A `503` from `/ready` means the API key was
not injected or is empty. Readiness does not call DashScope, so a valid-looking but
revoked key is detected only when a Gummy session starts.

## Cloudflare Tunnel boundary

For an existing Tunnel process running directly on the host, route its private
service target to `http://127.0.0.1:8765`. TLS terminates at Cloudflare; the FastAPI
container stays on the private loopback interface.

If `cloudflared` runs in a different container, loopback points to that container,
not the host. Attach it to the `echobridge_default` Docker network and target
`http://backend:8765`, or keep `cloudflared` as a host service.

Do not publish the current API to arbitrary users yet. The WebSocket and export
endpoints currently have no user authentication, quota enforcement, or tenant
isolation, so a public route could consume the shared DashScope balance and mix
session history.

## Updates and operations

Rebuild after pulling application changes:

```bash
git pull --ff-only
docker compose up -d --build --remove-orphans
docker compose ps
```

Inspect recent logs:

```bash
docker compose logs --tail=200 backend
```

Stop the service without deleting the image:

```bash
docker compose down
```

No application data volume is mounted in this phase because history is intentionally
ephemeral. Container replacement clears history and the in-memory phrase identifier.

## Next production phase

Before connecting the Chrome Web Store build to this endpoint, add:

1. User login and short-lived WebSocket access tokens.
2. Per-user concurrency, duration, and spend limits.
3. Session-scoped history storage and explicit retention rules.
4. Allowed extension origin checks and a configurable production API URL.
5. Metrics for active sessions, Gummy failures, latency, and estimated cost.
6. Backup routing or a documented outage mode for the home-server single point of failure.
