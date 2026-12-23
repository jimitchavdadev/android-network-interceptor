import {
  buildRandomizedRequest,
  isLoopbackUrl,
  parseCurlCommand,
  type BuiltRequest,
  type DynamicParam,
  type ParamSource,
  type ParsedCurlDetails,
} from "../src/curlParser.ts";

type FilterMode = "all" | ParamSource | "selected";
type OutputTab = "selected" | "results";

interface RunLogEntry {
  run: number;
  mode: "live" | "dry-run";
  status?: number;
  durationMs?: number;
  url: string;
  randomizedValues: Record<string, unknown>;
  bodyPreview?: string | null;
  error?: string;
}

const curlInput = document.getElementById("curl-input") as HTMLTextAreaElement;
const parseErrorEl = document.getElementById("parse-error") as HTMLDivElement;
const metaMethodEl = document.getElementById("meta-method") as HTMLSpanElement;
const metaUrlEl = document.getElementById("meta-url") as HTMLSpanElement;
const searchInput = document.getElementById("search-input") as HTMLInputElement;
const visibleCountEl = document.getElementById("visible-count") as HTMLSpanElement;
const selectedPillCountEl = document.getElementById("selected-pill-count") as HTMLSpanElement;
const selectedBadgeEl = document.getElementById("selected-badge") as HTMLSpanElement;
const runsBadgeEl = document.getElementById("runs-badge") as HTMLSpanElement;
const paramsListEl = document.getElementById("params-list") as HTMLDivElement;
const selectedOutputEl = document.getElementById("selected-output") as HTMLPreElement;

const repeatCountInput = document.getElementById("repeat-count") as HTMLInputElement;
const targetPolicyBadge = document.getElementById("target-policy-badge") as HTMLSpanElement;
const triggerStatusEl = document.getElementById("trigger-status") as HTMLDivElement;
const btnDryRun = document.getElementById("btn-dry-run") as HTMLButtonElement;
const btnTrigger = document.getElementById("btn-trigger") as HTMLButtonElement;
const tabSelected = document.getElementById("tab-selected") as HTMLButtonElement;
const tabResults = document.getElementById("tab-results") as HTMLButtonElement;

const btnLoadSample = document.getElementById("btn-load-sample") as HTMLButtonElement;
const btnClearInput = document.getElementById("btn-clear-input") as HTMLButtonElement;
const fileInput = document.getElementById("file-input") as HTMLInputElement;
const btnSelectVisible = document.getElementById("btn-select-visible") as HTMLButtonElement;
const btnDeselectVisible = document.getElementById("btn-deselect-visible") as HTMLButtonElement;
const btnClearSelected = document.getElementById("btn-clear-selected") as HTMLButtonElement;
const btnCopyJson = document.getElementById("btn-copy-json") as HTMLButtonElement;
const btnDownloadJson = document.getElementById("btn-download-json") as HTMLButtonElement;
const filterButtons = Array.from(document.querySelectorAll<HTMLButtonElement>(".pill"));

let parsedDetails: ParsedCurlDetails | null = null;
const selectedIds = new Set<string>();
let filterMode: FilterMode = "all";
let outputTab: OutputTab = "selected";
let searchQuery = "";
let runLogs: RunLogEntry[] = [];
let isRunning = false;

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function highlightMatch(text: string, query: string): string {
  const escaped = escapeHtml(text);
  if (!query) {
    return escaped;
  }
  const safePattern = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(${safePattern})`, "gi");
  return escaped.replace(regex, "<mark>$1</mark>");
}

function getFilteredParams(): DynamicParam[] {
  if (!parsedDetails) {
    return [];
  }
  const q = searchQuery.trim().toLowerCase();
  return parsedDetails.params.filter((param) => {
    if (filterMode === "selected" && !selectedIds.has(param.id)) {
      return false;
    }
    if (
      (filterMode === "body" || filterMode === "header" || filterMode === "query") &&
      param.source !== filterMode
    ) {
      return false;
    }
    if (!q) {
      return true;
    }
    return (
      param.path.toLowerCase().includes(q) ||
      param.key.toLowerCase().includes(q) ||
      param.value.toLowerCase().includes(q) ||
      param.source.toLowerCase().includes(q)
    );
  });
}

function buildSelectedObject(): Record<string, unknown> {
  if (!parsedDetails) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const param of parsedDetails.params) {
    if (!selectedIds.has(param.id)) {
      continue;
    }
    const outputKey = param.source === "body" ? param.path : `${param.source}.${param.path}`;
    out[outputKey] = param.rawValue;
  }
  return out;
}

function getCurrentOutputPayload(): unknown {
  return outputTab === "selected" ? buildSelectedObject() : runLogs;
}

function renderOutputDrawer(): void {
  const count = selectedIds.size;
  selectedPillCountEl.textContent = String(count);
  selectedBadgeEl.textContent = String(count);
  runsBadgeEl.textContent = String(runLogs.length);
  tabSelected.classList.toggle("active", outputTab === "selected");
  tabResults.classList.toggle("active", outputTab === "results");
  selectedOutputEl.textContent = JSON.stringify(getCurrentOutputPayload(), null, 2);
}

function updateTriggerControls(): void {
  if (!parsedDetails || !parsedDetails.url) {
    targetPolicyBadge.textContent = "No target";
    targetPolicyBadge.className = "badge";
    btnDryRun.disabled = true;
    btnTrigger.disabled = true;
    return;
  }

  btnDryRun.disabled = isRunning;
  const localAllowed = isLoopbackUrl(parsedDetails.url);
  if (localAllowed) {
    targetPolicyBadge.textContent = "Localhost target";
    targetPolicyBadge.className = "badge badge-local";
    btnTrigger.disabled = isRunning;
  } else {
    targetPolicyBadge.textContent = "External host (dry-run only)";
    targetPolicyBadge.className = "badge badge-blocked";
    btnTrigger.disabled = true;
  }
}

function setStatus(message: string, isError = false): void {
  triggerStatusEl.hidden = !message;
  triggerStatusEl.textContent = message;
  triggerStatusEl.classList.toggle("is-error", isError);
}

function renderParamsList(): void {
  const visible = getFilteredParams();
  const total = parsedDetails?.params.length ?? 0;
  visibleCountEl.textContent = `${visible.length} / ${total} params`;

  if (!parsedDetails || total === 0) {
    paramsListEl.innerHTML = `<div class="empty-state">Paste a cURL command or click "Load Local Sample" to inspect parameters.</div>`;
    renderOutputDrawer();
    updateTriggerControls();
    return;
  }

  if (visible.length === 0) {
    paramsListEl.innerHTML = `<div class="empty-state">No parameters match "${escapeHtml(searchQuery)}" under the "${filterMode}" filter.</div>`;
    renderOutputDrawer();
    updateTriggerControls();
    return;
  }

  const q = searchQuery.trim();
  const fragment = document.createDocumentFragment();

  for (const param of visible) {
    const isSelected = selectedIds.has(param.id);
    const row = document.createElement("label");
    row.className = `param-row${isSelected ? " is-selected" : ""}`;
    row.dataset.paramId = param.id;

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "param-checkbox";
    checkbox.checked = isSelected;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) {
        selectedIds.add(param.id);
      } else {
        selectedIds.delete(param.id);
      }
      row.classList.toggle("is-selected", checkbox.checked);
      renderOutputDrawer();
      if (filterMode === "selected") {
        renderParamsList();
      }
    });

    const main = document.createElement("div");
    main.className = "param-main";
    main.innerHTML = `
      <div class="param-top">
        <span class="source-badge source-${param.source}">${param.source}</span>
        <span class="param-path">${highlightMatch(param.path, q)}</span>
        <span class="type-badge">${param.valueType}</span>
      </div>
      <div class="param-value">${highlightMatch(param.value, q)}</div>
    `;

    row.appendChild(checkbox);
    row.appendChild(main);
    fragment.appendChild(row);
  }

  paramsListEl.replaceChildren(fragment);
  renderOutputDrawer();
  updateTriggerControls();
}

function reparseInput(): void {
  const raw = curlInput.value.trim();
  if (!raw) {
    parsedDetails = null;
    selectedIds.clear();
    parseErrorEl.hidden = true;
    metaMethodEl.textContent = "—";
    metaUrlEl.textContent = "Paste a cURL command targeting localhost";
    setStatus("");
    renderParamsList();
    return;
  }

  try {
    const next = parseCurlCommand(raw);
    const validIds = new Set(next.params.map((p) => p.id));
    for (const existing of Array.from(selectedIds)) {
      if (!validIds.has(existing)) {
        selectedIds.delete(existing);
      }
    }
    if (selectedIds.size === 0 && filterMode === "selected") {
      filterMode = "all";
      for (const b of filterButtons) {
        b.classList.toggle("active", b.dataset.filter === "all");
      }
    }
    parsedDetails = next;
    parseErrorEl.hidden = true;
    metaMethodEl.textContent = next.method;
    metaUrlEl.textContent = next.url || "(no URL detected)";
    setStatus("");
    renderParamsList();
  } catch (err) {
    parseErrorEl.hidden = false;
    parseErrorEl.textContent = err instanceof Error ? err.message : String(err);
    updateTriggerControls();
  }
}

function getRunCount(): number {
  const parsed = Number.parseInt(repeatCountInput.value, 10);
  if (Number.isNaN(parsed) || parsed < 1) {
    return 1;
  }
  return Math.min(parsed, 500);
}

function runDryPreview(): void {
  if (!parsedDetails) return;
  const n = getRunCount();
  repeatCountInput.value = String(n);
  const entries: RunLogEntry[] = [];

  for (let i = 1; i <= n; i += 1) {
    const built: BuiltRequest = buildRandomizedRequest(parsedDetails, selectedIds);
    entries.push({
      run: i,
      mode: "dry-run",
      url: built.url,
      randomizedValues: built.randomizedValues,
      bodyPreview: built.body,
    });
  }

  runLogs = entries;
  outputTab = "results";
  setStatus(`Generated ${n} dry-run payload(s) locally (0 network requests sent).`);
  renderOutputDrawer();
}

async function runLiveTrigger(): Promise<void> {
  if (!parsedDetails || !isLoopbackUrl(parsedDetails.url) || isRunning) {
    return;
  }
  const n = getRunCount();
  repeatCountInput.value = String(n);

  isRunning = true;
  runLogs = [];
  outputTab = "results";
  updateTriggerControls();
  setStatus(`Running 0 / ${n} requests against ${parsedDetails.url}...`);
  renderOutputDrawer();

  let successCount = 0;
  let errorCount = 0;

  try {
    for (let i = 1; i <= n; i += 1) {
      const built = buildRandomizedRequest(parsedDetails, selectedIds);
      try {
        const res = await fetch("/api/trigger", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            method: built.method,
            url: built.url,
            headers: built.headers,
            body: built.body,
          }),
        });
        const data = (await res.json()) as {
          status?: number;
          durationMs?: number;
          error?: string;
        };
        if (!res.ok) {
          errorCount += 1;
          runLogs.push({
            run: i,
            mode: "live",
            status: res.status,
            url: built.url,
            randomizedValues: built.randomizedValues,
            error: data.error ?? `HTTP ${res.status}`,
          });
        } else {
          successCount += 1;
          runLogs.push({
            run: i,
            mode: "live",
            status: data.status,
            durationMs: data.durationMs,
            url: built.url,
            randomizedValues: built.randomizedValues,
          });
        }
      } catch (err) {
        errorCount += 1;
        runLogs.push({
          run: i,
          mode: "live",
          url: built.url,
          randomizedValues: built.randomizedValues,
          error: err instanceof Error ? err.message : String(err),
        });
      }

      if (i === n || i % 5 === 0) {
        setStatus(
          `Completed ${i} / ${n} (${successCount} ok, ${errorCount} failed)`,
          errorCount > 0,
        );
        renderOutputDrawer();
      }
    }
  } finally {
    isRunning = false;
    updateTriggerControls();
    renderOutputDrawer();
  }
}

async function loadSampleCurl(): Promise<void> {
  try {
    const res = await fetch("/api/sample");
    if (!res.ok) {
      throw new Error(`Sample unavailable (HTTP ${res.status})`);
    }
    curlInput.value = await res.text();
    selectedIds.clear();
    runLogs = [];
    outputTab = "selected";
    reparseInput();
  } catch (err) {
    parseErrorEl.hidden = false;
    parseErrorEl.textContent = err instanceof Error ? err.message : String(err);
  }
}

curlInput.addEventListener("input", reparseInput);

searchInput.addEventListener("input", () => {
  searchQuery = searchInput.value;
  renderParamsList();
});

for (const btn of filterButtons) {
  btn.addEventListener("click", () => {
    filterMode = (btn.dataset.filter as FilterMode) ?? "all";
    for (const b of filterButtons) {
      b.classList.toggle("active", b === btn);
    }
    renderParamsList();
  });
}

tabSelected.addEventListener("click", () => {
  outputTab = "selected";
  renderOutputDrawer();
});

tabResults.addEventListener("click", () => {
  outputTab = "results";
  renderOutputDrawer();
});

btnSelectVisible.addEventListener("click", () => {
  for (const param of getFilteredParams()) {
    selectedIds.add(param.id);
  }
  renderParamsList();
});

btnDeselectVisible.addEventListener("click", () => {
  for (const param of getFilteredParams()) {
    selectedIds.delete(param.id);
  }
  renderParamsList();
});

btnClearSelected.addEventListener("click", () => {
  selectedIds.clear();
  renderParamsList();
});

btnDryRun.addEventListener("click", runDryPreview);
btnTrigger.addEventListener("click", () => {
  void runLiveTrigger();
});

btnLoadSample.addEventListener("click", () => {
  void loadSampleCurl();
});

btnClearInput.addEventListener("click", () => {
  curlInput.value = "";
  searchInput.value = "";
  searchQuery = "";
  selectedIds.clear();
  runLogs = [];
  outputTab = "selected";
  reparseInput();
});

fileInput.addEventListener("change", () => {
  const file = fileInput.files?.[0];
  if (!file) return;
  file.text().then((content) => {
    curlInput.value = content;
    selectedIds.clear();
    runLogs = [];
    reparseInput();
    fileInput.value = "";
  });
});

btnCopyJson.addEventListener("click", async () => {
  const payload = JSON.stringify(getCurrentOutputPayload(), null, 2);
  await navigator.clipboard.writeText(payload);
  const prev = btnCopyJson.textContent;
  btnCopyJson.textContent = "Copied!";
  setTimeout(() => {
    btnCopyJson.textContent = prev;
  }, 1200);
});

btnDownloadJson.addEventListener("click", () => {
  const payload = JSON.stringify(getCurrentOutputPayload(), null, 2);
  const blob = new Blob([payload], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = outputTab === "selected" ? "selected-curl-params.json" : "trigger-run-log.json";
  link.click();
  URL.revokeObjectURL(url);
});

void loadSampleCurl();
