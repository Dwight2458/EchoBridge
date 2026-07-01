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
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

Create a project-root `.env.local` file:

```powershell
@'
DASHSCOPE_API_KEY=sk-...
DASHSCOPE_WORKSPACE_ID=your-workspace-id
# Optional endpoint values copied from Alibaba Cloud Model Studio when needed:
# DASHSCOPE_BASE_HTTP_API_URL=https://dashscope.aliyuncs.com/api/v1
# DASHSCOPE_BASE_COMPATIBLE_API_URL=https://dashscope.aliyuncs.com/compatible-mode/v1
# DASHSCOPE_BASE_WEBSOCKET_HOST=dashscope.aliyuncs.com
'@ | Set-Content -Path .env.local -Encoding UTF8
```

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
.\.venv\Scripts\python.exe -m uvicorn echobridge.app:app --app-dir backend --host 127.0.0.1 --port 8765
```

Health check:

```powershell
Invoke-RestMethod http://127.0.0.1:8765/health
```

## Chrome extension setup

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Click **Load unpacked**.
4. Select `C:\Users\24582\Projects\EchoBridge\extension`.
5. Start the backend, open a tab with speech audio, then use the EchoBridge popup.

## Tests

Backend:

```powershell
.\.venv\Scripts\python.exe -m pytest
```

Extension:

```powershell
cd extension
npm test
```

## MVP limits

- This prototype is for local demos, not Chrome Web Store release.
- API keys stay in the local backend and are never stored in the extension.
- Hot words improve ASR recognition; they do not force a specific Chinese translation.
- SRT timestamps are estimated from received final subtitle times because Gummy event timestamps are not normalized in this MVP.
- Voice playback, two-way conversation, multi-speaker channel separation, cloud auth, and billing protection are intentionally out of scope.
