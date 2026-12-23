# AGENTS.md

Repository guide for AI coding agents and developers working in `android-network-interceptor`.

## 1. What This Repository Is

`android-network-interceptor` is a three-part toolkit for capturing Android app HTTP/HTTPS traffic (including `gzip`-compressed Protocol Buffers payloads such as Firebase Analytics), inspecting captured `curl` requests, and running localized parameter-randomization tests:

1. **HTTPS & Protobuf Interceptor (`interceptor.py`)**
   - A `mitmproxy` addon that logs every intercepted HTTP/HTTPS request to `captured_requests.jsonl` (gitignored).
   - Decompresses `gzip` request bodies, extracts printable ASCII tokens, and runs a schema-less Protocol Buffers wire decoder (`decode_protobuf_wire`) on `app-measurement.com` payloads.

2. **cURL Parameter Inspector & Local Runner (`server.ts`, `frontend/`, `src/curlParser.ts`, `index.ts`)**
   - **Shared parser (`src/curlParser.ts`):**
     - `parseCurlCommand(curlText)`: tokenizes POSIX `curl` commands (`-X`/`--request`, `-H`/`--header`, `-d`/`--data`/`--data-raw`/`--data-binary`/`--data-urlencode`, URL query params) and recursively flattens all discovered `query`, `header`, and `body` parameters into dot/index paths.
     - `randomizeParamValue` & `buildRandomizedRequest`: generates type- and format-preserving randomized values for user-selected parameters.
     - `isLoopbackUrl`: restricts live request execution to `localhost`, `127.0.0.1`, and `[::1]`.
     - `parseCurlTelemetry`: extracts a fixed telemetry summary object (or array for batched payloads) used by the CLI.
   - **Web UI (`server.ts` + `frontend/index.html`, `frontend/app.ts`, `frontend/styles.css`):**
     - Served via `Bun.serve` on `PORT` (default `3000`).
     - Routes: `/` (bundled frontend), `GET /api/sample` (generic local sample cURL), `POST /api/echo` (local sink returning `200 OK`), and `POST /api/trigger` (executes `localhost`/`127.0.0.1`/`[::1]` requests only; returns `403` for external hosts).
     - Features real-time parameter search, source filtering (`All`, `Body`, `Headers`, `Query`, `Randomize`), multi-select parameter checkboxes, `Dry-Run Preview` (`n` local payloads, 0 network calls), and `Trigger Queries` (`n` live requests to loopback targets).
   - **CLI (`index.ts`):** Parses a `curl` file (defaults to `sample_curl.txt`, or `-` for stdin) and prints extracted telemetry JSON.

3. **Sample React Native Android App (`sample-app/`)**
   - React Native `0.89.0` app (`applicationId` / `namespace`: `com.nexus.app`) instrumented with `@react-native-firebase/app` (`27.2.0`) and `@react-native-firebase/analytics` (`27.2.0`).
   - Uses the modular Firebase Analytics v27 API in `sample-app/App.tsx` (`getAnalytics`, `setAnalyticsCollectionEnabled`, `getAppInstanceId`, `logEvent`, `setUserId`, `setUserProperty`) with buttons for `select_content`, `add_to_cart`, `purchase`, `demo_button_tap`, and user ID/property updates.
   - Includes `sample-app/android/app/src/main/res/xml/network_security_config.xml` trusting both `system` and `user` CAs (referenced by `AndroidManifest.xml`).

---

## 2. Repository Layout

```text
.
├── AGENTS.md                 # Agent & contributor guide
├── CLAUDE.md                 # Pointer to AGENTS.md
├── README.md                 # Human quick-start
├── package.json              # Root Bun scripts (start, cli, typecheck)
├── tsconfig.json             # Root TS config (excludes sample-app, .venv)
├── index.ts                  # CLI entrypoint for curl telemetry extraction
├── server.ts                 # Bun.serve host for frontend + /api/{sample,echo,trigger}
├── interceptor.py            # mitmproxy addon with protobuf wire decoder
├── sample_curl.txt           # Generic localhost cURL sample
├── src/
│   └── curlParser.ts         # Shared cURL tokenizer, flattener, randomizer, builder
├── frontend/
│   ├── index.html            # Inspector UI shell
│   ├── app.ts                # Client state, search, multi-select, dry-run/trigger
│   └── styles.css            # Dark theme UI styles
└── sample-app/               # React Native Android Firebase Analytics app
    ├── App.tsx
    └── android/
```

---

## 3. Common Commands

### Root TypeScript / Frontend / CLI (Bun)
```bash
bun install
bun run typecheck                  # Runs `bun check` (checks root, src/, frontend/)
bun run start                      # Starts web UI at http://localhost:3000/
bun run cli sample_curl.txt        # Parses sample_curl.txt via index.ts
cat sample_curl.txt | bun run cli -
```

### Android Traffic Interception (`mitmproxy`)
```bash
python3 -m venv .venv
.venv/bin/pip install mitmproxy
.venv/bin/mitmdump -s interceptor.py -p 8080 --listen-host 0.0.0.0 --set ssl_insecure=true
```
- On Android 14+ emulators (`google_apis` with `adb root`), system apps and Google Play Services read CAs from `/apex/com.android.conscrypt/cacerts` in addition to `/system/etc/security/cacerts`.
- When pointing an emulator at a host HTTP proxy (`10.0.2.2:8080`), React Native debug builds may attempt to reach Metro on `10.0.2.2:8081` through the proxy; building `assembleRelease` embeds the JS bundle in the APK so no Metro connection is needed.

### Sample Android App (`sample-app/`)
1. Place your own Firebase config at `sample-app/android/app/google-services.json` (matching `com.nexus.app`, or update `applicationId`/`namespace` in `sample-app/android/app/build.gradle`).
2. Install JS dependencies and build:
```bash
cd sample-app
npm install
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=x86_64
```

---

## 4. Guardrails & Conventions

- **Never commit secrets or capture artifacts:** `.gitignore` excludes `**/google-services.json`, `captured_requests.jsonl`, `*_screenview_curl.txt`, `*-apks/`, `*.apk`, `.venv/`, `node_modules/`, and Android build/Gradle outputs. Keep it that way.
- **Keep `/api/trigger` loopback-only:** `server.ts` enforces `isLoopbackUrl(targetUrl)` and must not be opened up to send automated randomized traffic to external third-party hosts.
- **TypeScript scope:** Root `tsconfig.json` includes DOM libs for `frontend/app.ts` and excludes `sample-app/` (which has its own `sample-app/tsconfig.json`). Always run `bun run typecheck` after editing `src/`, `frontend/`, `index.ts`, or `server.ts`.
- **Modular Firebase API:** `sample-app/` uses `@react-native-firebase/analytics` v27+, which exports modular functions (`getAnalytics`, `logEvent`, etc.) rather than a default export.
