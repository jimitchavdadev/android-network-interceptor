export type ParamSource = "body" | "header" | "query";

export interface DynamicParam {
  id: string;
  source: ParamSource;
  path: string;
  key: string;
  value: string;
  rawValue: unknown;
  valueType: "string" | "number" | "boolean" | "null" | "object" | "array";
}

export interface ParsedCurlDetails {
  method: string;
  url: string;
  headers: Record<string, string>;
  queryParams: Record<string, string>;
  bodyRaw: string;
  bodyJson: unknown;
  params: DynamicParam[];
}

export interface BuiltRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string | null;
  randomizedValues: Record<string, unknown>;
}

export interface ExtractedTelemetryParams {
  event_id: string | null;
  timestamp: string | null;
  device_model: string | null;
  os: string | null;
  platform: string | null;
  device_brand: string | null;
  gvuid: string | null;
  timezone: string | null;
  session_duration: string | null;
  client_id: string | null;
  gvclient_id: string | null;
  session_id: string | null;
  device_id: string | null;
  screen_page_load_time: string | null;
  internet_speed: string | null;
}

/**
 * Split a POSIX shell command string into argv tokens, preserving quoted payloads
 * and collapsing backslash-newline line continuations.
 */
export function tokenizeShellCommand(input: string): string[] {
  const normalized = input.replace(/\\\r?\n/g, " ");
  const tokens: string[] = [];
  let current = "";
  let inToken = false;
  let i = 0;

  while (i < normalized.length) {
    const ch = normalized[i]!;

    if (ch === "'" || ch === '"') {
      const quote = ch;
      inToken = true;
      i += 1;
      while (i < normalized.length && normalized[i] !== quote) {
        if (quote === '"' && normalized[i] === "\\" && i + 1 < normalized.length) {
          i += 1;
        }
        current += normalized[i]!;
        i += 1;
      }
      i += 1;
      continue;
    }

    if (ch === "\\" && i + 1 < normalized.length) {
      inToken = true;
      current += normalized[i + 1]!;
      i += 2;
      continue;
    }

    if (/\s/.test(ch)) {
      if (inToken) {
        tokens.push(current);
        current = "";
        inToken = false;
      }
      i += 1;
      continue;
    }

    inToken = true;
    current += ch;
    i += 1;
  }

  if (inToken) {
    tokens.push(current);
  }
  return tokens;
}

function getValueType(value: unknown): DynamicParam["valueType"] {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  const t = typeof value;
  if (t === "string" || t === "number" || t === "boolean") return t;
  return "object";
}

function flattenValue(
  value: unknown,
  path: string,
  key: string,
  source: ParamSource,
  out: DynamicParam[],
): void {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      out.push({
        id: `${source}:${path}`,
        source,
        path,
        key,
        value: "[]",
        rawValue: value,
        valueType: "array",
      });
      return;
    }
    value.forEach((item, idx) => {
      const nextPath = path ? `${path}[${idx}]` : `[${idx}]`;
      flattenValue(item, nextPath, `${key}[${idx}]`, source, out);
    });
    return;
  }

  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) {
      out.push({
        id: `${source}:${path}`,
        source,
        path,
        key,
        value: "{}",
        rawValue: value,
        valueType: "object",
      });
      return;
    }
    for (const [childKey, childVal] of entries) {
      const nextPath = path ? `${path}.${childKey}` : childKey;
      flattenValue(childVal, nextPath, childKey, source, out);
    }
    return;
  }

  out.push({
    id: `${source}:${path}`,
    source,
    path,
    key,
    value: value === null ? "null" : String(value),
    rawValue: value,
    valueType: getValueType(value),
  });
}

function parseUrlAndQuery(rawUrl: string): { url: string; queryParams: Record<string, string> } {
  const queryParams: Record<string, string> = {};
  if (!rawUrl) {
    return { url: "", queryParams };
  }
  try {
    const parsed = new URL(rawUrl);
    for (const [k, v] of parsed.searchParams.entries()) {
      queryParams[k] = v;
    }
    return { url: parsed.toString(), queryParams };
  } catch {
    return { url: rawUrl, queryParams };
  }
}

/**
 * Parse any curl command string into method, URL, headers, body, and a dynamically
 * flattened list of all discovered query, header, and body parameters.
 */
export function parseCurlCommand(curlText: string): ParsedCurlDetails {
  const tokens = tokenizeShellCommand(curlText.trim());
  if (tokens.length === 0) {
    throw new Error("Curl input is empty.");
  }

  let method = "";
  let rawUrl = "";
  const headers: Record<string, string> = {};
  const dataParts: string[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (i === 0 && tok === "curl") {
      continue;
    }

    if ((tok === "-X" || tok === "--request") && i + 1 < tokens.length) {
      method = tokens[++i]!.toUpperCase();
      continue;
    }
    const reqMatch = tok.match(/^--request=(.+)$/);
    if (reqMatch && reqMatch[1]) {
      method = reqMatch[1].toUpperCase();
      continue;
    }

    if ((tok === "-H" || tok === "--header") && i + 1 < tokens.length) {
      const headerLine = tokens[++i]!;
      const colonIdx = headerLine.indexOf(":");
      if (colonIdx > 0) {
        const name = headerLine.slice(0, colonIdx).trim();
        const value = headerLine.slice(colonIdx + 1).trim();
        headers[name] = value;
      }
      continue;
    }

    if (
      (tok === "--data-raw" ||
        tok === "--data" ||
        tok === "--data-binary" ||
        tok === "--data-urlencode" ||
        tok === "-d") &&
      i + 1 < tokens.length
    ) {
      dataParts.push(tokens[++i]!);
      continue;
    }

    const dataEq = tok.match(/^--(data-raw|data|data-binary|data-urlencode)=(.*)$/s);
    if (dataEq && dataEq[2] !== undefined) {
      dataParts.push(dataEq[2]);
      continue;
    }

    if (tok === "--url" && i + 1 < tokens.length) {
      rawUrl = tokens[++i]!;
      continue;
    }

    if (!tok.startsWith("-") && !rawUrl) {
      rawUrl = tok;
    }
  }

  const bodyRaw = dataParts.join("&");
  if (!method) {
    method = dataParts.length > 0 ? "POST" : "GET";
  }

  const { url, queryParams } = parseUrlAndQuery(rawUrl);
  const params: DynamicParam[] = [];

  for (const [k, v] of Object.entries(queryParams)) {
    params.push({
      id: `query:${k}`,
      source: "query",
      path: k,
      key: k,
      value: v,
      rawValue: v,
      valueType: "string",
    });
  }

  for (const [k, v] of Object.entries(headers)) {
    params.push({
      id: `header:${k}`,
      source: "header",
      path: k,
      key: k,
      value: v,
      rawValue: v,
      valueType: "string",
    });
  }

  let bodyJson: unknown = null;
  if (bodyRaw.trim()) {
    try {
      bodyJson = JSON.parse(bodyRaw);
      flattenValue(bodyJson, "", "body", "body", params);
    } catch {
      const sp = new URLSearchParams(bodyRaw);
      const entries = Array.from(sp.entries());
      if (entries.length > 0 && bodyRaw.includes("=")) {
        for (const [k, v] of entries) {
          params.push({
            id: `body:${k}`,
            source: "body",
            path: k,
            key: k,
            value: v,
            rawValue: v,
            valueType: "string",
          });
        }
      } else {
        params.push({
          id: "body:raw",
          source: "body",
          path: "raw",
          key: "raw",
          value: bodyRaw,
          rawValue: bodyRaw,
          valueType: "string",
        });
      }
    }
  }

  return {
    method,
    url,
    headers,
    queryParams,
    bodyRaw,
    bodyJson,
    params,
  };
}

/** Check whether a URL resolves to a local loopback host (localhost / 127.0.0.1 / ::1). */
export function isLoopbackUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1";
  } catch {
    return false;
  }
}

function randomHex(length: number): string {
  const chars = "0123456789abcdef";
  let out = "";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i += 1) {
    out += chars[bytes[i]! % 16]!;
  }
  return out;
}

function randomAlphaNum(length: number): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  for (let i = 0; i < length; i += 1) {
    out += chars[bytes[i]! % chars.length]!;
  }
  return out;
}

function randomInt(min: number, max: number): number {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

/** Generate a format- and type-preserving randomized value for a discovered parameter. */
export function randomizeParamValue(param: DynamicParam): unknown {
  const raw = param.rawValue;
  const keyLower = param.key.toLowerCase();

  if (typeof raw === "boolean") {
    return Math.random() < 0.5;
  }

  if (typeof raw === "number") {
    if (Number.isInteger(raw)) {
      const bound = Math.max(10, Math.abs(raw) * 2);
      return randomInt(raw >= 0 ? 1 : -bound, bound);
    }
    return Number((Math.random() * Math.max(10, Math.abs(raw) * 2)).toFixed(2));
  }

  if (raw === null || typeof raw !== "string") {
    return raw;
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)) {
    return crypto.randomUUID();
  }

  if (
    (keyLower.includes("time") || keyLower === "ts") &&
    /^\d{10,13}$/.test(raw)
  ) {
    const jitter = randomInt(-600_000, 600_000);
    const nowMs = Date.now() + jitter;
    return raw.length === 10 ? String(Math.floor(nowMs / 1000)) : String(nowMs);
  }

  if (/^\d+$/.test(raw)) {
    const min = raw.length > 1 ? 10 ** Math.min(raw.length - 1, 6) : 0;
    const max = Math.max(min + 9, Math.min(10 ** raw.length - 1, 9_999_999));
    return String(randomInt(min, max));
  }

  const unitMatch = raw.match(/^(\d+(?:\.\d+)?)(\s*[a-zA-Z/%]+)$/);
  if (unitMatch && unitMatch[1] && unitMatch[2]) {
    const decimals = unitMatch[1].includes(".") ? unitMatch[1].split(".")[1]!.length : 0;
    const val = (Math.random() * 100).toFixed(decimals);
    return `${val}${unitMatch[2]}`;
  }

  if (/^[0-9a-f]{8,}$/i.test(raw)) {
    return randomHex(raw.length);
  }

  if (/^[0-9a-f-]+$/i.test(raw) && raw.includes("-")) {
    return raw
      .split("-")
      .map((seg) => (/^\d+$/.test(seg) ? String(randomInt(10000, 999999)) : randomHex(seg.length)))
      .join("-");
  }

  if (keyLower.includes("timezone")) {
    const zones = ["UTC", "GMT", "America/New_York", "Europe/London", "Asia/Kolkata", "Asia/Tokyo"];
    return zones[randomInt(0, zones.length - 1)]!;
  }

  if (keyLower.includes("brand")) {
    const brands = ["google", "samsung", "oneplus", "xiaomi", "motorola"];
    return brands[randomInt(0, brands.length - 1)]!;
  }

  if (keyLower.includes("model") || keyLower.includes("devicename")) {
    const models = ["Pixel_8", "SM-S918B", "CPH2449", "23049PCD8G", "sdk_gphone64_x86_64"];
    return models[randomInt(0, models.length - 1)]!;
  }

  if (keyLower === "operatingsystem" || keyLower === "os") {
    const systems = ["Android", "iOS", "Linux"];
    return systems[randomInt(0, systems.length - 1)]!;
  }

  if (keyLower === "platform") {
    const platforms = ["Android App", "iOS App", "Web"];
    return platforms[randomInt(0, platforms.length - 1)]!;
  }

  return `${raw.slice(0, 12).replace(/\s+/g, "_")}_${randomAlphaNum(6)}`;
}

function setNestedJsonPath(target: unknown, dotPath: string, value: unknown): void {
  if (!dotPath || target === null || typeof target !== "object") {
    return;
  }
  const segments: Array<string | number> = [];
  const tokenRegex = /([^.[\]]+)|\[(\d+)\]/g;
  let match: RegExpExecArray | null;
  while ((match = tokenRegex.exec(dotPath)) !== null) {
    if (match[1] !== undefined) {
      segments.push(match[1]);
    } else if (match[2] !== undefined) {
      segments.push(Number(match[2]));
    }
  }
  if (segments.length === 0) return;

  let cursor: any = target;
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i]!;
    if (cursor[seg] === undefined || cursor[seg] === null || typeof cursor[seg] !== "object") {
      return;
    }
    cursor = cursor[seg];
  }
  const last = segments[segments.length - 1]!;
  cursor[last] = value;
}

/**
 * Build a concrete HTTP request from a parsed curl command, randomizing only the
 * parameters whose IDs appear in `randomizeIds`.
 */
export function buildRandomizedRequest(
  parsed: ParsedCurlDetails,
  randomizeIds: Set<string>,
): BuiltRequest {
  const headers: Record<string, string> = { ...parsed.headers };
  const randomizedValues: Record<string, unknown> = {};

  let nextUrl = parsed.url;
  let urlObj: URL | null = null;
  try {
    urlObj = new URL(parsed.url);
  } catch {
    urlObj = null;
  }

  let nextBodyJson = parsed.bodyJson !== null ? structuredClone(parsed.bodyJson) : null;
  const formEntries =
    nextBodyJson === null && parsed.bodyRaw.includes("=")
      ? new URLSearchParams(parsed.bodyRaw)
      : null;
  let nextRawBody = parsed.bodyRaw;

  for (const param of parsed.params) {
    if (!randomizeIds.has(param.id)) {
      continue;
    }
    const newVal = randomizeParamValue(param);
    const outKey = param.source === "body" ? param.path : `${param.source}.${param.path}`;
    randomizedValues[outKey] = newVal;

    if (param.source === "query" && urlObj) {
      urlObj.searchParams.set(param.path, String(newVal));
    } else if (param.source === "header") {
      headers[param.path] = String(newVal);
    } else if (param.source === "body") {
      if (nextBodyJson !== null) {
        setNestedJsonPath(nextBodyJson, param.path, newVal);
      } else if (formEntries) {
        formEntries.set(param.path, String(newVal));
      } else if (param.path === "raw") {
        nextRawBody = String(newVal);
      }
    }
  }

  if (urlObj) {
    nextUrl = urlObj.toString();
  }

  let body: string | null = null;
  if (parsed.bodyRaw.trim()) {
    if (nextBodyJson !== null) {
      body = JSON.stringify(nextBodyJson);
    } else if (formEntries) {
      body = formEntries.toString();
    } else {
      body = nextRawBody;
    }
  }

  return {
    method: parsed.method,
    url: nextUrl,
    headers,
    body,
    randomizedValues,
  };
}

function asStringOrNull(val: unknown): string | null {
  if (val === undefined || val === null) {
    return null;
  }
  return String(val);
}

function extractFromRecord(
  record: Record<string, unknown>,
  headers: Record<string, string>,
): ExtractedTelemetryParams {
  const ctx = (record.context ?? {}) as Record<string, unknown>;
  const eventData = (record.event_data ?? {}) as Record<string, unknown>;
  const platformHeader = Object.entries(headers).find(
    ([k]) => k.toLowerCase() === "platform",
  )?.[1];

  return {
    event_id: asStringOrNull(record.event_id),
    timestamp: asStringOrNull(record.timestamp),
    device_model: asStringOrNull(ctx.DeviceModel),
    os: asStringOrNull(ctx.OperatingSystem),
    platform: asStringOrNull(ctx.Platform ?? platformHeader),
    device_brand: asStringOrNull(ctx.DeviceBrand),
    gvuid: asStringOrNull(ctx.GVUID),
    timezone: asStringOrNull(ctx.TimeZone),
    session_duration: asStringOrNull(ctx.SessionDuration),
    client_id: asStringOrNull(ctx.ClientID),
    gvclient_id: asStringOrNull(ctx.GvClientId),
    session_id: asStringOrNull(ctx.SessionId),
    device_id: asStringOrNull(eventData.device_id),
    screen_page_load_time: asStringOrNull(eventData.ScreenPageLoadTime),
    internet_speed: asStringOrNull(eventData.InternetSpeed),
  };
}

/** Parse a curl command string and extract the fixed telemetry parameters. */
export function parseCurlTelemetry(
  curlText: string,
): ExtractedTelemetryParams | ExtractedTelemetryParams[] {
  const parsed = parseCurlCommand(curlText);
  if (!parsed.bodyRaw.trim()) {
    throw new Error("No request body flag (-d / --data / --data-raw) found in curl command.");
  }

  if (Array.isArray(parsed.bodyJson)) {
    return parsed.bodyJson.map((item) =>
      extractFromRecord((item ?? {}) as Record<string, unknown>, parsed.headers),
    );
  }
  if (parsed.bodyJson && typeof parsed.bodyJson === "object") {
    return extractFromRecord(parsed.bodyJson as Record<string, unknown>, parsed.headers);
  }

  throw new Error("Parsed curl body is not a JSON object or array.");
}
