import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseCurlTelemetry } from "./src/curlParser.ts";

export { parseCurlCommand, parseCurlTelemetry } from "./src/curlParser.ts";
export type {
  DynamicParam,
  ExtractedTelemetryParams,
  ParamSource,
  ParsedCurlDetails,
} from "./src/curlParser.ts";

if (import.meta.main) {
  const target = process.argv[2] ?? "sample_curl.txt";
  const rawInput =
    target === "-" ? readFileSync(0, "utf-8") : readFileSync(resolve(target), "utf-8");
  const result = parseCurlTelemetry(rawInput);
  console.log(JSON.stringify(result, null, 2));
}
