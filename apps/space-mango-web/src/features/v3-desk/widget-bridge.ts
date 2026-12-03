export type WidgetImgPolicyV41 = "data-only" | "proxy"

export function resolveWidgetCspPolicy(
  imgPolicy: WidgetImgPolicyV41 = "data-only",
  hostOrigin?: string,
): string {
  const cleanedOrigin =
    typeof hostOrigin === "string"
      ? hostOrigin.trim().replace(/\/+$/, "")
      : ""
  const isValidHttpOrigin = /^https?:\/\/[^/\s;,'"]+$/i.test(cleanedOrigin)
  const imgSrc =
    imgPolicy === "proxy" && isValidHttpOrigin
      ? `img-src data: blob: ${cleanedOrigin}/api/v3/media/`
      : "img-src data: blob:"
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    imgSrc,
    "media-src 'none'",
    "object-src 'none'",
    "child-src 'none'",
    "worker-src 'none'",
    "font-src data:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ")
}

export const WIDGET_CSP_POLICY = resolveWidgetCspPolicy("data-only")

export const WIDGET_CSP_META = `<meta http-equiv="Content-Security-Policy" content="${WIDGET_CSP_POLICY}">`

export const WIDGET_SANDBOX_PATH = "/__widget-sandbox"

export const VEIL_CSS = "html, body { opacity: 0 !important; }"

export const WIDGET_MIN_HEIGHT_FLOOR_PX = 120
export const WIDGET_MAX_HEIGHT_CEILING_PX = 960

export type WidgetCapabilityV4 = "read" | "write" | "request_action"

export type WidgetThemeTokensV4 = Record<string, string>

export type WidgetActionRequestV4 = {
  requestId: string
  title: string
  summary: string
  actionKind: string
  payload: Record<string, unknown>
}

export type WidgetRpcMethodV4 =
  | "listRecords"
  | "createRecord"
  | "updateRecord"
  | "deleteRecord"
  | "runQuery"
  | "requestAction"

export type WidgetClientPortMessageV4 =
  | { kind: "ready" }
  | { kind: "height"; value: number }
  | {
      kind: "rpc"
      callId: string
      method: WidgetRpcMethodV4
      params: Record<string, unknown>
    }

export type WidgetHostPortMessageV4 =
  | { kind: "init"; html: string; themeTokens?: WidgetThemeTokensV4 }
  | {
      kind: "rpc-response"
      callId: string
      ok: true
      result: unknown
    }
  | {
      kind: "rpc-response"
      callId: string
      ok: false
      error: string
    }
  | { kind: "records-updated"; entityId: string }
  | { kind: "theme"; themeTokens: WidgetThemeTokensV4 }
  | { kind: "reveal" }

export type BuildSandboxedWidgetSrcdocInputV4 = {
  html: string
  themeTokens?: WidgetThemeTokensV4
  minHeightPx?: number
  imgPolicy?: WidgetImgPolicyV41
  hostOrigin?: string
}

const DEFAULT_THEME_TOKENS: WidgetThemeTokensV4 = {
  "--sm-bg": "#FAF7F0",
  "--sm-surface": "#FFFFFF",
  "--sm-surface-subtle": "#F5EFEB",
  "--sm-surface-tinted": "#F4EFE6",
  "--sm-ink": "#0F1D3A",
  "--sm-ink-muted": "#53627A",
  "--sm-border": "#E4DED2",
  "--sm-border-strong": "#CFC6B6",
  "--sm-accent": "#FF8A00",
  "--sm-accent-highlight": "#FFC76A",
  "--sm-accent-soft": "#FFF4E0",
  "--sm-radius": "14px",
  "--sm-radius-card": "20px",
}

const EXTRACTED_TOKEN_NAMES = [
  "--sm-bg",
  "--sm-surface",
  "--sm-surface-subtle",
  "--sm-surface-tinted",
  "--sm-ink",
  "--sm-ink-muted",
  "--sm-border",
  "--sm-border-strong",
  "--sm-accent",
  "--sm-accent-highlight",
  "--sm-radius-card",
] as const

/**
 * Resolves the effective capability ceiling for a Live Card, forcing `['read']`
 * whenever `readOnly` is true (e.g., viewer role or shared public links).
 */
export function resolveEffectiveCapabilities(
  capabilities: ReadonlyArray<WidgetCapabilityV4> | undefined,
  readOnly = false,
): WidgetCapabilityV4[] {
  if (readOnly) {
    return ["read"]
  }
  const filtered = (capabilities ?? []).filter(
    (cap): cap is WidgetCapabilityV4 =>
      cap === "read" || cap === "write" || cap === "request_action",
  )
  return filtered.length > 0 ? Array.from(new Set(filtered)) : ["read"]
}

/**
 * Checks whether a requested capability is permitted by the card's declaration
 * and current read-only ceiling.
 */
export function isAllowedWidgetCapability(
  capabilities: ReadonlyArray<WidgetCapabilityV4> | undefined,
  requiredCapability: WidgetCapabilityV4,
  readOnly = false,
): boolean {
  const effective = resolveEffectiveCapabilities(capabilities, readOnly)
  return effective.includes(requiredCapability)
}

/**
 * Clamps a dynamic card height measurement safely between 120px and 960px.
 */
export function clampWidgetHeight(
  heightPx: number,
  minHeightPx = 240,
  maxHeightPx = WIDGET_MAX_HEIGHT_CEILING_PX,
): number {
  const floor = Math.max(
    WIDGET_MIN_HEIGHT_FLOOR_PX,
    Math.min(WIDGET_MAX_HEIGHT_CEILING_PX, Math.round(minHeightPx)),
  )
  const ceiling = Math.max(
    floor,
    Math.min(WIDGET_MAX_HEIGHT_CEILING_PX, Math.round(maxHeightPx)),
  )
  const value = Number.isFinite(heightPx) ? Math.round(heightPx) : floor
  return Math.max(floor, Math.min(ceiling, value))
}

/**
 * Extracts active `--sm-*` CSS custom properties from a DOM host element with warm cream defaults.
 */
export function extractThemeCssTokens(
  element?: Element | null,
): WidgetThemeTokensV4 {
  const tokens: WidgetThemeTokensV4 = { ...DEFAULT_THEME_TOKENS }
  if (typeof window === "undefined") {
    return tokens
  }
  const target = element ?? document.documentElement
  if (!target) {
    return tokens
  }
  const computed = window.getComputedStyle(target)
  for (const name of EXTRACTED_TOKEN_NAMES) {
    const val = computed.getPropertyValue(name).trim()
    if (val) {
      tokens[name] = val
    }
  }
  if (!tokens["--sm-accent-soft"] && tokens["--sm-surface-subtle"]) {
    tokens["--sm-accent-soft"] = tokens["--sm-surface-subtle"]
  }
  return tokens
}

function safeInlineJson(value: unknown): string {
  return JSON.stringify(value ?? null)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
}

function sanitizeCssValue(value: string): string {
  return String(value ?? "").replace(/[;{}<>]/g, "").trim()
}

function buildThemeCssBlock(themeTokens: WidgetThemeTokensV4): string {
  const entries = Object.entries(themeTokens)
    .filter(([key]) => /^--[a-zA-Z0-9-]+$/.test(key))
    .map(([key, value]) => `  ${key}: ${sanitizeCssValue(value)};`)
  return `:root {\n${entries.join("\n")}\n}`
}

function buildBootShimScript(
  themeTokens: WidgetThemeTokensV4,
  minHeightPx: number,
): string {
  const safeTokensJson = safeInlineJson(themeTokens)
  const safeMinHeight = clampWidgetHeight(minHeightPx, WIDGET_MIN_HEIGHT_FLOOR_PX, WIDGET_MAX_HEIGHT_CEILING_PX)

  return `(function () {
  if (window.__spaceMango) return;
  var INITIAL_TOKENS = ${safeTokensJson};
  var MIN_HEIGHT_PX = ${safeMinHeight};
  var port = null;
  var callCounter = 0;
  var pendingCalls = Object.create(null);
  var outboundQueue = [];
  var recordsListeners = [];
  var themeListeners = [];
  var readyCalled = false;
  var lastHeight = 0;
  var heightScheduled = false;
  var readyPingTimer = null;
  var readyPingCount = 0;

  function applyThemeTokens(tokens) {
    if (!tokens || typeof tokens !== "object") return;
    var root = document.documentElement;
    if (!root) return;
    var keys = Object.keys(tokens);
    for (var i = 0; i < keys.length; i++) {
      var key = keys[i];
      if (key.indexOf("--") === 0 && tokens[key] !== undefined && tokens[key] !== null) {
        root.style.setProperty(key, String(tokens[key]));
      }
    }
  }

  function removeVeil() {
    var veil = document.getElementById("sm-veil-css");
    if (veil && veil.parentNode) {
      veil.parentNode.removeChild(veil);
    }
  }

  function postToPort(msg) {
    if (port) {
      port.postMessage(msg);
    } else {
      outboundQueue.push(msg);
    }
  }

  function flushQueue() {
    if (!port || outboundQueue.length === 0) return;
    var items = outboundQueue.splice(0, outboundQueue.length);
    for (var i = 0; i < items.length; i++) {
      port.postMessage(items[i]);
    }
  }

  function measureHeight() {
    var body = document.body;
    var docEl = document.documentElement;
    var bodyRect = body ? Math.ceil(body.getBoundingClientRect().height) : 0;
    var bodyScroll = body ? Math.ceil(body.scrollHeight) : 0;
    var docScroll = docEl ? Math.ceil(docEl.scrollHeight) : 0;
    var measured = body ? Math.max(bodyRect, bodyScroll) : docScroll;
    if (!measured || measured < MIN_HEIGHT_PX) {
      measured = Math.max(measured || 0, MIN_HEIGHT_PX);
    }
    return Math.max(120, Math.min(960, measured));
  }

  function emitHeightNow() {
    heightScheduled = false;
    var nextHeight = measureHeight();
    if (nextHeight !== lastHeight) {
      lastHeight = nextHeight;
      postToPort({ kind: "height", value: nextHeight });
    }
  }

  function scheduleHeightMeasure() {
    if (heightScheduled) return;
    heightScheduled = true;
    if (typeof window.requestAnimationFrame === "function") {
      window.requestAnimationFrame(emitHeightNow);
    } else {
      window.setTimeout(emitHeightNow, 16);
    }
  }

  function invokeRpc(method, params, timeoutMs) {
    return new Promise(function (resolve, reject) {
      callCounter += 1;
      var callId = "rpc_" + callCounter + "_" + Date.now();
      var timer = window.setTimeout(function () {
        if (pendingCalls[callId]) {
          delete pendingCalls[callId];
          reject(new Error("Request timed out."));
        }
      }, timeoutMs || 30000);
      pendingCalls[callId] = {
        resolve: function (val) {
          window.clearTimeout(timer);
          resolve(val);
        },
        reject: function (err) {
          window.clearTimeout(timer);
          reject(err);
        }
      };
      postToPort({
        kind: "rpc",
        callId: callId,
        method: method,
        params: params && typeof params === "object" ? params : {}
      });
    });
  }

  function handlePortMessage(event) {
    var msg = event && event.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.kind === "rpc-response" && msg.callId && pendingCalls[msg.callId]) {
      var entry = pendingCalls[msg.callId];
      delete pendingCalls[msg.callId];
      if (msg.ok) {
        entry.resolve(msg.result);
      } else {
        entry.reject(new Error(msg.error || "Unable to complete action."));
      }
      return;
    }
    if (msg.kind === "records-updated") {
      for (var i = 0; i < recordsListeners.length; i++) {
        try {
          recordsListeners[i]({ entityId: msg.entityId || "" });
        } catch (_e) {}
      }
      scheduleHeightMeasure();
      return;
    }
    if (msg.kind === "theme") {
      applyThemeTokens(msg.themeTokens);
      for (var j = 0; j < themeListeners.length; j++) {
        try {
          themeListeners[j](msg.themeTokens || {});
        } catch (_e) {}
      }
      return;
    }
    if (msg.kind === "reveal") {
      removeVeil();
      scheduleHeightMeasure();
    }
  }

  function onHostConnect(event) {
    var data = event && event.data;
    if (!data || data.type !== "sm-widget-connect") return;
    if (!event.ports || !event.ports[0]) return;
    if (port) return;
    port = event.ports[0];
    if (readyPingTimer !== null) {
      window.clearInterval(readyPingTimer);
      readyPingTimer = null;
    }
    port.onmessage = handlePortMessage;
    if (typeof port.start === "function") {
      port.start();
    }
    if (data.themeTokens) {
      applyThemeTokens(data.themeTokens);
    }
    flushQueue();
    scheduleHeightMeasure();
  }

  function setupObservers() {
    if (typeof ResizeObserver === "function" && document.body) {
      var ro = new ResizeObserver(function () {
        scheduleHeightMeasure();
      });
      ro.observe(document.body);
    }
    if (typeof MutationObserver === "function" && document.body) {
      var mo = new MutationObserver(function () {
        scheduleHeightMeasure();
      });
      mo.observe(document.body, { childList: true, subtree: true, attributes: true });
    }
    window.addEventListener("resize", scheduleHeightMeasure);
    scheduleHeightMeasure();
  }

  applyThemeTokens(INITIAL_TOKENS);
  window.addEventListener("message", onHostConnect);

  function sendReadyPing() {
    if (port || !window.parent || window.parent === window) return;
    window.parent.postMessage({ type: "sm-widget-ready" }, "*");
  }

  sendReadyPing();
  readyPingTimer = window.setInterval(function () {
    readyPingCount += 1;
    if (port || readyPingCount > 40) {
      window.clearInterval(readyPingTimer);
      readyPingTimer = null;
      return;
    }
    sendReadyPing();
  }, 50);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      sendReadyPing();
      setupObservers();
    }, { once: true });
  } else {
    setupObservers();
  }

  window.addEventListener("load", function () {
    sendReadyPing();
    scheduleHeightMeasure();
  }, { once: true });

  window.setTimeout(function () {
    removeVeil();
    scheduleHeightMeasure();
  }, 4500);

  var api = Object.freeze({
    ready: function () {
      removeVeil();
      if (!readyCalled) {
        readyCalled = true;
        postToPort({ kind: "ready" });
      }
      scheduleHeightMeasure();
    },
    listRecords: function (params) {
      return invokeRpc("listRecords", params || {});
    },
    createRecord: function (params) {
      return invokeRpc("createRecord", params || {});
    },
    updateRecord: function (params) {
      return invokeRpc("updateRecord", params || {});
    },
    deleteRecord: function (params) {
      return invokeRpc("deleteRecord", params || {});
    },
    runQuery: function (params) {
      return invokeRpc("runQuery", params || {});
    },
    requestAction: function (params) {
      return invokeRpc("requestAction", params || {}, 120000);
    },
    onRecordsUpdated: function (cb) {
      if (typeof cb !== "function") return function () {};
      recordsListeners.push(cb);
      return function () {
        recordsListeners = recordsListeners.filter(function (fn) { return fn !== cb; });
      };
    },
    onThemeChanged: function (cb) {
      if (typeof cb !== "function") return function () {};
      themeListeners.push(cb);
      return function () {
        themeListeners = themeListeners.filter(function (fn) { return fn !== cb; });
      };
    }
  });

  Object.defineProperty(window, "__spaceMango", {
    value: api,
    writable: false,
    configurable: false,
    enumerable: true
  });
})();`
}

/**
 * Wraps validated widget HTML with the strict non-overridable CSP `<meta>`,
 * zero-flash `VEIL_CSS`, initial theme custom properties, and the
 * `window.__spaceMango` MessageChannel boot shim BEFORE any widget script executes.
 */
export function buildSandboxedWidgetSrcdoc({
  html,
  themeTokens,
  minHeightPx = 240,
  imgPolicy = "data-only",
  hostOrigin,
}: BuildSandboxedWidgetSrcdocInputV4): string {
  const resolvedTokens = { ...DEFAULT_THEME_TOKENS, ...(themeTokens ?? {}) }
  const cspMeta = `<meta http-equiv="Content-Security-Policy" content="${resolveWidgetCspPolicy(imgPolicy, hostOrigin)}">`
  const headPayload = [
    cspMeta,
    `<style id="sm-veil-css">${VEIL_CSS}</style>`,
    `<style id="sm-theme-tokens">${buildThemeCssBlock(resolvedTokens)}</style>`,
    `<script>${buildBootShimScript(resolvedTokens, minHeightPx)}</script>`,
  ].join("\n")

  const rawHtml = String(html ?? "")
  const headOpenMatch = /<head\b[^>]*>/i.exec(rawHtml)
  if (headOpenMatch) {
    const insertAt = headOpenMatch.index + headOpenMatch[0].length
    return `${rawHtml.slice(0, insertAt)}\n${headPayload}\n${rawHtml.slice(insertAt)}`
  }

  const htmlOpenMatch = /<html\b[^>]*>/i.exec(rawHtml)
  if (htmlOpenMatch) {
    const insertAt = htmlOpenMatch.index + htmlOpenMatch[0].length
    return `${rawHtml.slice(0, insertAt)}\n<head>\n${headPayload}\n</head>\n${rawHtml.slice(insertAt)}`
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
${headPayload}
</head>
<body>
${rawHtml}
</body>
</html>`
}
