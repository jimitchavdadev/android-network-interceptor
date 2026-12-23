# android-network-interceptor

Toolkit for intercepting Android app network traffic (including Firebase Analytics protobuf payloads) and inspecting/randomizing captured cURL requests locally.

## Components

1. **HTTPS Interceptor ([interceptor.py](interceptor.py))**
   - `mitmproxy` addon that captures HTTP/HTTPS requests, decompresses `gzip` bodies, decodes `app-measurement.com` Protocol Buffers wire trees (`protobuf_wire`), and logs records to `captured_requests.jsonl`.
   - Run with:
     ```bash
     .venv/bin/mitmdump -s interceptor.py -p 8080 --listen-host 0.0.0.0 --set ssl_insecure=true
     ```

2. **Sample React Native Android App (`sample-app/`)**
   - React Native `0.89.0` app (`com.nexus.app`) instrumented with `@react-native-firebase/analytics`.
   - Place your own `google-services.json` at `sample-app/android/app/google-services.json` before building.

3. **cURL Parameter Inspector & Local Runner (`server.ts`, `frontend/`, `src/curlParser.ts`, `index.ts`)**
   - Web UI (`bun run start` → `http://localhost:3000/`): paste any `curl` command, dynamically flatten all `query`, `header`, and `body` parameters, search/filter, select parameters to randomize, preview `n` dry-run payloads, or trigger `n` requests against `localhost` targets.
   - CLI (`bun run cli sample_curl.txt`): parse a `curl` command and extract telemetry parameters as JSON.

## Setup

```bash
bun install
bun run typecheck
bun run start
```
