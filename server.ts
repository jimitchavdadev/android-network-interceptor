import indexHtml from "./frontend/index.html";
import { isLoopbackUrl } from "./src/curlParser.ts";

const PORT = Number(process.env.PORT ?? 3000);

const GENERIC_SAMPLE_CURL = `curl -X POST 'http://localhost:${PORT}/api/echo?env=local&version=1' \\
  -H 'content-type: application/json' \\
  -H 'x-request-source: automation-runner' \\
  --data-raw '{
  "event_id": "a1b2c3d4-e5f6-4789-abcd-1234567890ef",
  "event_name": "screen_view",
  "timestamp": "1797010632085",
  "context": {
    "DeviceModel": "Pixel_8",
    "OperatingSystem": "Android",
    "Platform": "Android App",
    "DeviceBrand": "google",
    "TimeZone": "UTC",
    "SessionDuration": "45",
    "ClientID": "9ef4ca78-d1cb-4005-b104-1457b0aa346d",
    "SessionId": "ee754c82c5f56b3083b2a278a5dc25c6"
  },
  "event_data": {
    "device_id": "bb572938b7b567e8",
    "ScreenName": "home",
    "ScreenPageLoadTime": "1797010632035",
    "InternetSpeed": "12.5 mbps"
  }
}'
`;

interface TriggerRequestBody {
  method?: string;
  url?: string;
  headers?: Record<string, string>;
  body?: string | null;
}

const server = Bun.serve({
  port: PORT,
  routes: {
    "/": indexHtml,
    "/api/sample": () =>
      new Response(GENERIC_SAMPLE_CURL, {
        headers: { "Content-Type": "text/plain; charset=utf-8" },
      }),
    "/api/echo": async (req) => {
      const rawBody = await req.text();
      let parsedBody: unknown = rawBody;
      try {
        parsedBody = rawBody ? JSON.parse(rawBody) : null;
      } catch {
        parsedBody = rawBody;
      }
      return Response.json({
        ok: true,
        receivedAt: new Date().toISOString(),
        method: req.method,
        url: req.url,
        body: parsedBody,
      });
    },
    "/api/trigger": async (req) => {
      if (req.method !== "POST") {
        return Response.json({ error: "Method not allowed" }, { status: 405 });
      }
      const payload = (await req.json()) as TriggerRequestBody;
      const targetUrl = payload.url ?? "";
      if (!isLoopbackUrl(targetUrl)) {
        return Response.json(
          {
            error:
              "Live execution is restricted to localhost / 127.0.0.1 targets only. Use Dry-Run Preview for external URLs.",
          },
          { status: 403 },
        );
      }

      const method = (payload.method ?? "GET").toUpperCase();
      const headers = new Headers();
      for (const [k, v] of Object.entries(payload.headers ?? {})) {
        const lower = k.toLowerCase();
        if (lower === "content-length" || lower === "host" || lower === "connection") {
          continue;
        }
        headers.set(k, v);
      }

      const started = performance.now();
      const res = await fetch(targetUrl, {
        method,
        headers,
        body: method === "GET" || method === "HEAD" ? undefined : (payload.body ?? undefined),
      });
      const durationMs = Math.round(performance.now() - started);
      const responseText = await res.text();

      return Response.json({
        status: res.status,
        statusText: res.statusText,
        durationMs,
        responsePreview: responseText.slice(0, 400),
      });
    },
  },
  development: process.env.NODE_ENV !== "production" && {
    hmr: true,
    console: true,
  },
});

console.log(`cURL Parameter Inspector listening at ${server.url}`);
