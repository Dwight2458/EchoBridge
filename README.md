# EchoBridge MVP

EchoBridge is a local prototype for realtime browser-tab speech translation subtitles. The MVP uses a Chrome MV3 extension for capture/UI and a local Python FastAPI service for Alibaba Cloud Model Studio Gummy/DashScope calls.

## What is included

- Current-tab audio capture with Chrome `tabCapture`.
- Offscreen document audio pipeline that keeps tab audio audible while streaming.
- AudioWorklet downsampling to 16 kHz mono PCM16.
- Local WebSocket bridge to Gummy realtime speech translation.
- Manual or automatic source language selection: `auto`, `en`, `ja`, `ko`, `ru`, `fr`.
- Fixed Simplified Chinese target language (`zh`).
- Partial and final subtitle overlay.
- Hot word phrase sync through DashScope `AsrPhraseManager`.
- Subtitle history export as JSONL or SRT.

## Backend setup

```powershell
cd C:\Users\24582\Projects\EchoBridge
uv sync
```

Create a project-root `.env.local` file. `.env.example` lists every supported setting:

```powershell
Copy-Item .env.example .env.local
```

Set `DASHSCOPE_API_KEY` in that file. `DASHSCOPE_WORKSPACE_ID` is optional unless
the DashScope resource you use is scoped to a workspace.

The loader also accepts the field names from the original CSV export if you prefer to paste them into `.env.local`:

```text
apiKey=sk-...
workspaceId=...
dashScope=...
openAiCompatible=...
apiHost=...
```

Run the local service:

```powershell
uv run uvicorn echobridge.app:app --app-dir backend --host 127.0.0.1 --port 8765
```

Health check:

```powershell
Invoke-RestMethod http://127.0.0.1:8765/health
Invoke-RestMethod http://127.0.0.1:8765/ready
```

`/health` is a liveness check. `/ready` also verifies that DashScope credentials
are available, without making an external model request or returning a secret.

## Container deployment

Build and start the backend with Docker Compose:

```powershell
docker compose up -d --build
docker compose ps
docker compose logs -f backend
```

The container runs as a non-root user, has a read-only filesystem, and starts one
Uvicorn process. Compose publishes it on `127.0.0.1:8765` by default so an
existing host-level reverse proxy or Cloudflare Tunnel can forward to it without
opening the port on the LAN or public internet.

To change the host port or bind address, set values for the Compose command only:

```powershell
$env:ECHOBRIDGE_PORT = "18765"
$env:ECHOBRIDGE_BIND_ADDRESS = "127.0.0.1"
docker compose up -d
```

See [Container deployment](docs/container-deployment.md) for home-server rollout,
updates, health checks, and current production limitations.

## Chrome extension setup

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked**.
4. Select `C:\Users\24582\Projects\EchoBridge\extension`.
5. Start the backend, open a tab with speech audio, then use the EchoBridge popup.

## Tests

Backend:

```powershell
uv run pytest
```

Extension:

```powershell
cd extension
npm test
```

## MVP limits

- The backend is container-ready, but public user authentication, quotas, billing,
  and tenant isolation are not implemented yet. Do not expose it as an unrestricted
  public API.
- API keys stay in the backend and are never stored in the extension.
- Hot words improve ASR recognition; they do not force a specific Chinese translation.
- SRT timestamps are estimated from received final subtitle times because Gummy event timestamps are not normalized in this MVP.
- Voice playback, two-way conversation, multi-speaker channel separation, cloud auth, and billing protection are intentionally out of scope.
