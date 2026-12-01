import crypto from 'node:crypto';
import { resolveV3LlmConfig } from './nebula-llm.js';

const OPENROUTER_API_URL = 'https://openrouter.ai/api/v1/chat/completions';

export const MAX_WIDGET_HTML_BYTES = 98304;

const ALLOWED_CAPABILITIES = new Set(['read', 'write', 'request_action']);

const BANNED_HTML_PATTERNS = [
  { id: 'fetch', pattern: /\bfetch\s*\(/i, message: 'Disallowed network call (fetch).' },
  { id: 'xmlhttprequest', pattern: /\bXMLHttpRequest\b/i, message: 'Disallowed network API (XMLHttpRequest).' },
  { id: 'websocket', pattern: /\bWebSocket\b/i, message: 'Disallowed network API (WebSocket).' },
  { id: 'eventsource', pattern: /\bEventSource\b/i, message: 'Disallowed network API (EventSource).' },
  { id: 'sendbeacon', pattern: /\bnavigator\s*\.\s*sendBeacon\b/i, message: 'Disallowed network API (navigator.sendBeacon).' },
  { id: 'window_open', pattern: /\bwindow\s*\.\s*open\s*\(/i, message: 'Disallowed popup/navigation call (window.open).' },
  { id: 'document_cookie', pattern: /\bdocument\s*\.\s*cookie\b/i, message: 'Disallowed cookie access (document.cookie).' },
  { id: 'localstorage', pattern: /\blocalStorage\b/i, message: 'Disallowed browser storage (localStorage).' },
  { id: 'sessionstorage', pattern: /\bsessionStorage\b/i, message: 'Disallowed browser storage (sessionStorage).' },
  { id: 'indexeddb', pattern: /\bindexedDB\b/i, message: 'Disallowed browser storage (indexedDB).' },
  { id: 'eval', pattern: /\beval\s*\(/i, message: 'Disallowed dynamic evaluation (eval).' },
  { id: 'new_function', pattern: /\bnew\s+Function\b/i, message: 'Disallowed dynamic code constructor (new Function).' },
  { id: 'script_src', pattern: /<\s*script[^>]*\bsrc\s*=/i, message: 'Disallowed external script tag (<script src=...> ).' },
  { id: 'link_rel', pattern: /<\s*link[^>]*\brel\s*=/i, message: 'Disallowed external link tag (<link rel=...> ).' },
  { id: 'iframe', pattern: /<\s*iframe\b/i, message: 'Disallowed nested frame tag (<iframe>).' },
  { id: 'object', pattern: /<\s*object\b/i, message: 'Disallowed embedded object tag (<object>).' },
  { id: 'embed', pattern: /<\s*embed\b/i, message: 'Disallowed embedded plugin tag (<embed>).' },
  { id: 'javascript_uri', pattern: /javascript\s*:/i, message: 'Disallowed javascript: URI scheme.' },
  { id: 'external_src', pattern: /\bsrc\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i, message: 'Disallowed external URL in src attribute.' },
  { id: 'external_href', pattern: /\bhref\s*=\s*(?:["']\s*)?(?:https?:)?\/\//i, message: 'Disallowed external URL in href attribute.' },
  { id: 'external_srcset', pattern: /\bsrcset\s*=\s*(?:"[^"]*(?:https?:)?\/\/[^"]*"|'[^']*(?:https?:)?\/\/[^']*'|(?:https?:)?\/\/\S*)/i, message: 'Disallowed external URL in srcset attribute.' },
  { id: 'external_css_url', pattern: /\burl\s*\(\s*(?:["']\s*)?(?:https?:)?\/\//i, message: 'Disallowed external URL in CSS url(...).' },
  { id: 'css_import', pattern: /@import\b/i, message: 'Disallowed CSS @import directive.' },
  { id: 'new_image', pattern: /\bnew\s+(?:window\s*\.\s*)?Image\b/i, message: 'Disallowed dynamic Image constructor (new Image).' },
  { id: 'ping_attr', pattern: /\bping\s*=/i, message: 'Disallowed hyperlink auditing attribute (ping=).' },
  { id: 'window_location', pattern: /\b(?:window|document|self|top|parent)\s*\.\s*location\b/i, message: 'Disallowed location navigation/exfiltration (window/document.location).' },
  { id: 'bare_location', pattern: /\blocation\s*=(?!=)/i, message: 'Disallowed bare location assignment (location=).' },
  { id: 'location_nav', pattern: /\blocation\s*\.\s*(?:href|assign|replace)\b/i, message: 'Disallowed location navigation/exfiltration (location.href/assign/replace).' },
  { id: 'bracket_exfil', pattern: /\[\s*['"`](?:location|cookie|fetch|eval|localStorage|sessionStorage|indexedDB)['"`]\s*\]/i, message: 'Disallowed bracket-property access to sensitive API.' },
  { id: 'meta_refresh', pattern: /<\s*meta\b[^>]*\bhttp-equiv\s*=\s*(?:["']\s*)?refresh\b/i, message: 'Disallowed meta refresh redirect (<meta http-equiv="refresh">).' },
  { id: 'form_action', pattern: /<\s*form\b[^>]*\baction\s*=/i, message: 'Disallowed form submission (<form action=...>).' },
];

function decodeHtmlNumericEntities(input) {
  return String(input || '')
    .replace(/&#(\d+);?/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    });
}

const THEME_PALETTES = {
  cream: { bg: '#FAF7F0', surface: '#FFFFFF', subtle: '#F5EFEB', ink: '#0F1D3A', muted: '#53627A', border: '#E4DED2', accent: '#FF8A00', accentSoft: '#FFF4E0' },
  linen: { bg: '#F7F5F0', surface: '#FFFFFF', subtle: '#F2EFE8', ink: '#14223A', muted: '#566479', border: '#E2DDD2', accent: '#E07A00', accentSoft: '#FFF2DF' },
  studio: { bg: '#F5F5F7', surface: '#FFFFFF', subtle: '#EDEDF1', ink: '#0E1726', muted: '#4B5565', border: '#DFE1E6', accent: '#FF8A00', accentSoft: '#FFF4E0' },
  mono: { bg: '#FAFAFA', surface: '#FFFFFF', subtle: '#F0F0F0', ink: '#111111', muted: '#555555', border: '#E0E0E0', accent: '#111111', accentSoft: '#EAEAEA' },
  mango: { bg: '#FFF8EE', surface: '#FFFFFF', subtle: '#FFF0DC', ink: '#182238', muted: '#5A6273', border: '#F7DFC0', accent: '#FF8A00', accentSoft: '#FFE7C7' },
  paper: { bg: '#FDFCFA', surface: '#FFFFFF', subtle: '#F8F5EE', ink: '#1A2433', muted: '#5C6777', border: '#EBE5D8', accent: '#FF8A00', accentSoft: '#FFF4E0' },
  forest: { bg: '#F4F7F4', surface: '#FFFFFF', subtle: '#E8F0EA', ink: '#0D2115', muted: '#435E4E', border: '#D2E0D4', accent: '#1F7A4D', accentSoft: '#E2F2E8' },
  midnight: { bg: '#0B132B', surface: '#131E3D', subtle: '#19274D', ink: '#FFFFFF', muted: '#A3B1CC', border: '#23335D', accent: '#FF9E2C', accentSoft: '#22335D' },
};

/**
 * Validates self-contained HTML for an isolated interactive Card against
 * size limits and banned network/storage/code-execution patterns.
 */
export function validateCustomWidgetHtml(html, { maxBytes = MAX_WIDGET_HTML_BYTES } = {}) {
  if (typeof html !== 'string') {
    return {
      valid: false,
      errors: ['Widget HTML must be a non-empty string.'],
      byteLength: 0,
    };
  }

  const byteLength = Buffer.byteLength(html, 'utf8');
  const errors = [];

  if (!html.trim()) {
    errors.push('Widget HTML cannot be empty.');
  }
  if (byteLength > maxBytes) {
    errors.push(`Widget HTML exceeds maximum allowed size (${byteLength} > ${maxBytes} bytes).`);
  }

  const normalizedHtml = decodeHtmlNumericEntities(html);
  for (const rule of BANNED_HTML_PATTERNS) {
    if (rule.pattern.test(html) || rule.pattern.test(normalizedHtml)) {
      errors.push(rule.message);
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    byteLength,
  };
}

function deriveWidgetTitle(prompt, explicitTitle) {
  if (explicitTitle && String(explicitTitle).trim()) {
    return String(explicitTitle).trim().slice(0, 64);
  }
  const cleaned = String(prompt || '')
    .replace(/^(please\s+)?(create|build|make|design|generate|give me)\s+(a|an|me|my|the)?\s*/i, '')
    .replace(/[.!?]+$/g, '')
    .trim();
  if (!cleaned) return 'Interactive Card';
  const words = cleaned.split(/\s+/).slice(0, 5).join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function escapeHtml(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function extractHtmlFromModelText(rawText) {
  if (typeof rawText !== 'string') return '';
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:html|htm)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) {
    return fenced[1].trim();
  }
  return trimmed;
}

function detectWidgetMode(prompt, entities, boundEntityIds) {
  const text = String(prompt || '').toLowerCase();
  if (/\b(timer|pomodoro|stopwatch|countdown|interval|focus\s*session|break\s*timer|workout\s*timer)\b/.test(text)) {
    return 'timer';
  }
  if (/\b(calculat|estimator|converter|split|tip|mortgage|loan|compound|roi|margin|bmi|macro|slider|percent)\b/.test(text)) {
    return 'calculator';
  }
  if (/\b(counter|tally|hydration|water|glasses|steps|reps|habit|streak|score|mood|check[\s-]?in)\b/.test(text)) {
    return 'counter';
  }
  if (boundEntityIds.length > 0 && entities[boundEntityIds[0]]) {
    return 'crud';
  }
  return 'calculator';
}

function resolvePalette(theme) {
  const key = typeof theme === 'string' ? theme : theme?.preset;
  return THEME_PALETTES[key] || THEME_PALETTES.cream;
}

function pickPrimaryEntitySchema(entities, boundEntityIds) {
  for (const eid of boundEntityIds) {
    if (entities?.[eid]) {
      return { entityId: eid, entity: entities[eid] };
    }
  }
  const firstKey = entities && typeof entities === 'object' ? Object.keys(entities)[0] : null;
  if (firstKey) {
    return { entityId: firstKey, entity: entities[firstKey] };
  }
  return { entityId: null, entity: null };
}

function buildDeterministicWidgetHtml({ prompt, title, entities, boundEntityIds, theme, capabilities }) {
  const palette = resolvePalette(theme);
  const mode = detectWidgetMode(prompt, entities, boundEntityIds);
  const { entityId: primaryEntityId, entity: primaryEntity } = pickPrimaryEntitySchema(entities, boundEntityIds);
  const fields = Object.entries(primaryEntity?.fields || {}).map(([id, def]) => ({
    id,
    slug: def.slug || id,
    label: def.label || def.slug || id,
    type: def.type || 'string',
    required: Boolean(def.required),
    options: Array.isArray(def.options) ? def.options : null,
  }));

  const configPayload = {
    title,
    prompt: String(prompt || '').slice(0, 240),
    mode,
    primaryEntityId,
    entityLabel: primaryEntity?.label || title,
    fields,
    capabilities,
  };

  const modeSubtitle =
    mode === 'timer'
      ? 'Interactive timer with quick session presets'
      : mode === 'calculator'
        ? 'Live interactive estimator with instant calculation'
        : mode === 'counter'
          ? 'Quick-tap counter & progress tracker'
          : primaryEntity
            ? `Live entries for ${primaryEntity.label || title}`
            : 'Interactive workspace card';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(title)}</title>
<style>
  :root {
    --sm-bg: ${palette.bg};
    --sm-surface: ${palette.surface};
    --sm-surface-subtle: ${palette.subtle};
    --sm-ink: ${palette.ink};
    --sm-ink-muted: ${palette.muted};
    --sm-border: ${palette.border};
    --sm-accent: ${palette.accent};
    --sm-accent-soft: ${palette.accentSoft};
    --sm-radius: 14px;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--sm-surface);
    color: var(--sm-ink);
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    line-height: 1.45;
  }
  .sm-wrap {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .sm-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 12px;
  }
  .sm-title {
    margin: 0;
    font-size: 1rem;
    font-weight: 700;
    letter-spacing: -0.01em;
  }
  .sm-sub {
    margin: 2px 0 0;
    font-size: 0.8125rem;
    color: var(--sm-ink-muted);
  }
  .sm-pill {
    display: inline-flex;
    align-items: center;
    padding: 4px 10px;
    border-radius: 999px;
    font-size: 0.75rem;
    font-weight: 700;
    background: var(--sm-accent-soft);
    color: var(--sm-ink);
    border: 1px solid var(--sm-border);
    white-space: nowrap;
  }
  .sm-panel {
    background: var(--sm-surface-subtle);
    border: 1px solid var(--sm-border);
    border-radius: var(--sm-radius);
    padding: 14px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .sm-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
    gap: 10px;
  }
  .sm-stat {
    background: var(--sm-surface);
    border: 1px solid var(--sm-border);
    border-radius: 12px;
    padding: 10px 12px;
  }
  .sm-stat-label {
    font-size: 0.72rem;
    font-weight: 600;
    color: var(--sm-ink-muted);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .sm-stat-val {
    margin-top: 2px;
    font-size: 1.35rem;
    font-weight: 800;
    color: var(--sm-ink);
  }
  .sm-row {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .sm-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
    flex: 1 1 160px;
  }
  .sm-label {
    font-size: 0.78rem;
    font-weight: 600;
    color: var(--sm-ink-muted);
    display: flex;
    justify-content: space-between;
  }
  .sm-input, .sm-select {
    width: 100%;
    min-height: 36px;
    padding: 7px 10px;
    border-radius: 10px;
    border: 1px solid var(--sm-border);
    background: var(--sm-surface);
    color: var(--sm-ink);
    font: inherit;
    font-size: 0.875rem;
  }
  .sm-range {
    width: 100%;
    accent-color: var(--sm-accent);
  }
  .sm-btn {
    min-height: 36px;
    padding: 7px 14px;
    border-radius: 10px;
    border: 1px solid var(--sm-border);
    background: var(--sm-surface);
    color: var(--sm-ink);
    font: inherit;
    font-size: 0.84rem;
    font-weight: 600;
    cursor: pointer;
  }
  .sm-btn:hover { border-color: var(--sm-accent); }
  .sm-btn-primary {
    background: var(--sm-accent);
    color: #0F1D3A;
    border-color: var(--sm-accent);
  }
  .sm-btn-danger {
    color: #B42318;
    border-color: #F3D0CE;
    background: #FEF3F2;
    padding: 4px 10px;
    min-height: 28px;
    font-size: 0.76rem;
  }
  .sm-bar-track {
    height: 8px;
    border-radius: 999px;
    background: var(--sm-border);
    overflow: hidden;
  }
  .sm-bar-fill {
    height: 100%;
    background: var(--sm-accent);
    transition: width 180ms ease;
  }
  .sm-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .sm-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 10px 12px;
    border-radius: 12px;
    border: 1px solid var(--sm-border);
    background: var(--sm-surface);
  }
  .sm-item-main {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .sm-item-title {
    font-size: 0.875rem;
    font-weight: 600;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sm-item-meta {
    font-size: 0.76rem;
    color: var(--sm-ink-muted);
  }
  .sm-status {
    font-size: 0.78rem;
    color: var(--sm-ink-muted);
  }
</style>
</head>
<body>
<div class="sm-wrap">
  <div class="sm-head">
    <div>
      <h2 class="sm-title" id="sm-title">${escapeHtml(title)}</h2>
      <p class="sm-sub">${escapeHtml(modeSubtitle)}</p>
    </div>
    <span class="sm-pill" id="sm-count-pill">Ready</span>
  </div>
  <div id="sm-interactive"></div>
  <div id="sm-records-section" style="display:none;">
    <div class="sm-row" style="justify-content:space-between; margin-bottom:6px;">
      <span class="sm-label" id="sm-records-heading">Saved entries</span>
      <span class="sm-status" id="sm-status"></span>
    </div>
    <ul class="sm-list" id="sm-records-list"></ul>
  </div>
</div>
<script>
(function () {
  var CFG = ${safeInlineJson(configPayload)};
  var state = {
    records: [],
    timerSeconds: 25 * 60,
    timerPresetSeconds: 25 * 60,
    timerRunning: false,
    timerHandle: null,
    counterValue: 0,
    counterGoal: 8,
    calcBase: 120,
    calcRate: 15,
    calcSplit: 2
  };

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function applyThemeTokens(tokens) {
    if (!tokens || typeof tokens !== 'object') return;
    var root = document.documentElement;
    for (var k in tokens) {
      if (Object.prototype.hasOwnProperty.call(tokens, k) && k.indexOf('--') === 0) {
        root.style.setProperty(k, String(tokens[k]));
      }
    }
  }

  function setStatus(msg) {
    var node = document.getElementById('sm-status');
    if (node) node.textContent = msg || '';
  }

  function canWrite() {
    return CFG.capabilities.indexOf('write') !== -1 && Boolean(CFG.primaryEntityId);
  }

  async function refreshRecords() {
    if (!window.__spaceMango || typeof window.__spaceMango.listRecords !== 'function' || !CFG.primaryEntityId) {
      renderRecords();
      return;
    }
    try {
      var rows = await window.__spaceMango.listRecords({ entityId: CFG.primaryEntityId, limit: 50 });
      state.records = Array.isArray(rows) ? rows : [];
      if (CFG.mode === 'counter') {
        state.counterValue = state.records.length;
      }
      renderInteractive();
      renderRecords();
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Unable to load entries');
    }
  }

  async function saveEntry(values) {
    if (!window.__spaceMango || typeof window.__spaceMango.createRecord !== 'function' || !CFG.primaryEntityId) {
      return;
    }
    setStatus('Saving…');
    try {
      await window.__spaceMango.createRecord({ entityId: CFG.primaryEntityId, values: values });
      setStatus('Saved');
      await refreshRecords();
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Could not save entry');
    }
  }

  async function removeEntry(recordId) {
    if (!window.__spaceMango || typeof window.__spaceMango.deleteRecord !== 'function' || !CFG.primaryEntityId) return;
    setStatus('Removing…');
    try {
      await window.__spaceMango.deleteRecord({ entityId: CFG.primaryEntityId, recordId: recordId });
      setStatus('Removed');
      await refreshRecords();
    } catch (err) {
      setStatus(err && err.message ? err.message : 'Could not remove entry');
    }
  }

  function buildPrimaryValues(titleText, numericValue) {
    var values = {};
    for (var i = 0; i < CFG.fields.length; i++) {
      var f = CFG.fields[i];
      if (i === 0 || f.required) {
        if (f.type === 'number' || f.type === 'currency' || f.type === 'progress' || f.type === 'rating') {
          values[f.id] = Number(numericValue || 1);
        } else if (f.type === 'boolean') {
          values[f.id] = true;
        } else if (f.type === 'date') {
          values[f.id] = new Date().toISOString().slice(0, 10);
        } else {
          values[f.id] = String(titleText || CFG.title);
        }
      } else if ((f.type === 'number' || f.type === 'currency') && numericValue !== undefined) {
        values[f.id] = Number(numericValue);
      }
    }
    return values;
  }

  function renderRecords() {
    var section = document.getElementById('sm-records-section');
    var list = document.getElementById('sm-records-list');
    var pill = document.getElementById('sm-count-pill');
    if (!section || !list) return;

    if (!CFG.primaryEntityId) {
      section.style.display = 'none';
      if (pill) pill.textContent = 'Interactive';
      return;
    }

    section.style.display = 'block';
    if (pill) pill.textContent = state.records.length + (state.records.length === 1 ? ' item' : ' items');
    list.textContent = '';

    if (state.records.length === 0) {
      var empty = el('li', 'sm-item');
      empty.appendChild(el('span', 'sm-item-meta', 'No saved entries yet. Add one above to get started.'));
      list.appendChild(empty);
      return;
    }

    for (var i = 0; i < state.records.length; i++) {
      var rec = state.records[i];
      var vals = rec.values || {};
      var li = el('li', 'sm-item');
      var main = el('div', 'sm-item-main');
      var primaryField = CFG.fields[0];
      var headline = primaryField && vals[primaryField.id] !== undefined ? vals[primaryField.id] : 'Entry';
      main.appendChild(el('span', 'sm-item-title', headline));

      var details = [];
      for (var j = 1; j < Math.min(CFG.fields.length, 4); j++) {
        var fld = CFG.fields[j];
        if (vals[fld.id] !== undefined && vals[fld.id] !== null && vals[fld.id] !== '') {
          details.push(fld.label + ': ' + String(vals[fld.id]));
        }
      }
      if (details.length > 0) {
        main.appendChild(el('span', 'sm-item-meta', details.join(' · ')));
      }
      li.appendChild(main);

      if (canWrite()) {
        var delBtn = el('button', 'sm-btn sm-btn-danger', 'Remove');
        delBtn.type = 'button';
        (function (id) {
          delBtn.addEventListener('click', function () { removeEntry(id); });
        })(rec.id);
        li.appendChild(delBtn);
      }
      list.appendChild(li);
    }
  }

  function renderTimer(host) {
    var panel = el('div', 'sm-panel');
    var mins = Math.floor(state.timerSeconds / 60);
    var secs = state.timerSeconds % 60;
    var formatted = String(mins).padStart(2, '0') + ':' + String(secs).padStart(2, '0');
    var pct = state.timerPresetSeconds > 0
      ? Math.round(((state.timerPresetSeconds - state.timerSeconds) / state.timerPresetSeconds) * 100)
      : 0;

    var stat = el('div', 'sm-stat');
    stat.appendChild(el('div', 'sm-stat-label', state.timerRunning ? 'Running' : 'Ready'));
    stat.appendChild(el('div', 'sm-stat-val', formatted));
    panel.appendChild(stat);

    var track = el('div', 'sm-bar-track');
    var fill = el('div', 'sm-bar-fill');
    fill.style.width = Math.max(0, Math.min(100, pct)) + '%';
    track.appendChild(fill);
    panel.appendChild(track);

    var controls = el('div', 'sm-row');
    var startBtn = el('button', 'sm-btn sm-btn-primary', state.timerRunning ? 'Pause' : 'Start');
    startBtn.type = 'button';
    startBtn.addEventListener('click', function () {
      if (state.timerRunning) {
        clearInterval(state.timerHandle);
        state.timerRunning = false;
      } else {
        state.timerRunning = true;
        state.timerHandle = setInterval(function () {
          if (state.timerSeconds > 0) {
            state.timerSeconds -= 1;
          } else {
            clearInterval(state.timerHandle);
            state.timerRunning = false;
          }
          renderInteractive();
        }, 1000);
      }
      renderInteractive();
    });
    controls.appendChild(startBtn);

    var resetBtn = el('button', 'sm-btn', 'Reset');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', function () {
      clearInterval(state.timerHandle);
      state.timerRunning = false;
      state.timerSeconds = state.timerPresetSeconds;
      renderInteractive();
    });
    controls.appendChild(resetBtn);

    [5, 15, 25].forEach(function (m) {
      var pBtn = el('button', 'sm-btn', m + 'm');
      pBtn.type = 'button';
      pBtn.addEventListener('click', function () {
        clearInterval(state.timerHandle);
        state.timerRunning = false;
        state.timerPresetSeconds = m * 60;
        state.timerSeconds = m * 60;
        renderInteractive();
      });
      controls.appendChild(pBtn);
    });

    if (canWrite()) {
      var logBtn = el('button', 'sm-btn', 'Log session');
      logBtn.type = 'button';
      logBtn.addEventListener('click', function () {
        var elapsedMin = Math.max(1, Math.round((state.timerPresetSeconds - state.timerSeconds) / 60) || Math.round(state.timerPresetSeconds / 60));
        saveEntry(buildPrimaryValues('Session (' + elapsedMin + ' min)', elapsedMin));
      });
      controls.appendChild(logBtn);
    }

    panel.appendChild(controls);
    host.appendChild(panel);
  }

  function renderCalculator(host) {
    var panel = el('div', 'sm-panel');
    var base = Number(state.calcBase) || 0;
    var rate = Number(state.calcRate) || 0;
    var split = Math.max(1, Number(state.calcSplit) || 1);
    var total = base + (base * rate) / 100;
    var perPerson = total / split;

    var grid = el('div', 'sm-grid');
    var s1 = el('div', 'sm-stat');
    s1.appendChild(el('div', 'sm-stat-label', 'Calculated Total'));
    s1.appendChild(el('div', 'sm-stat-val', total.toFixed(2)));
    grid.appendChild(s1);

    var s2 = el('div', 'sm-stat');
    s2.appendChild(el('div', 'sm-stat-label', 'Per Share (' + split + ')'));
    s2.appendChild(el('div', 'sm-stat-val', perPerson.toFixed(2)));
    grid.appendChild(s2);
    panel.appendChild(grid);

    var inputsRow = el('div', 'sm-row');
    function makeSlider(label, val, min, max, step, onChange) {
      var wrap = el('div', 'sm-field');
      var lbl = el('label', 'sm-label');
      lbl.appendChild(el('span', '', label));
      lbl.appendChild(el('span', '', String(val)));
      var range = el('input', 'sm-range');
      range.type = 'range';
      range.min = String(min);
      range.max = String(max);
      range.step = String(step);
      range.value = String(val);
      range.addEventListener('input', function (e) { onChange(Number(e.target.value)); });
      wrap.appendChild(lbl);
      wrap.appendChild(range);
      return wrap;
    }

    inputsRow.appendChild(makeSlider('Base amount', state.calcBase, 0, 2000, 5, function (v) { state.calcBase = v; renderInteractive(); }));
    inputsRow.appendChild(makeSlider('Adjustment %', state.calcRate, 0, 50, 1, function (v) { state.calcRate = v; renderInteractive(); }));
    inputsRow.appendChild(makeSlider('Split count', state.calcSplit, 1, 12, 1, function (v) { state.calcSplit = v; renderInteractive(); }));
    panel.appendChild(inputsRow);

    if (canWrite()) {
      var actions = el('div', 'sm-row');
      var saveBtn = el('button', 'sm-btn sm-btn-primary', 'Save calculation');
      saveBtn.type = 'button';
      saveBtn.addEventListener('click', function () {
        saveEntry(buildPrimaryValues('Estimate: ' + total.toFixed(2), Number(total.toFixed(2))));
      });
      actions.appendChild(saveBtn);
      panel.appendChild(actions);
    }

    host.appendChild(panel);
  }

  function renderCounter(host) {
    var panel = el('div', 'sm-panel');
    var pct = state.counterGoal > 0 ? Math.min(100, Math.round((state.counterValue / state.counterGoal) * 100)) : 0;

    var grid = el('div', 'sm-grid');
    var s1 = el('div', 'sm-stat');
    s1.appendChild(el('div', 'sm-stat-label', 'Current Count'));
    s1.appendChild(el('div', 'sm-stat-val', String(state.counterValue)));
    grid.appendChild(s1);

    var s2 = el('div', 'sm-stat');
    s2.appendChild(el('div', 'sm-stat-label', 'Goal Progress'));
    s2.appendChild(el('div', 'sm-stat-val', pct + '%'));
    grid.appendChild(s2);
    panel.appendChild(grid);

    var track = el('div', 'sm-bar-track');
    var fill = el('div', 'sm-bar-fill');
    fill.style.width = pct + '%';
    track.appendChild(fill);
    panel.appendChild(track);

    var row = el('div', 'sm-row');
    var minusBtn = el('button', 'sm-btn', '- 1');
    minusBtn.type = 'button';
    minusBtn.addEventListener('click', function () {
      state.counterValue = Math.max(0, state.counterValue - 1);
      renderInteractive();
    });
    var plusBtn = el('button', 'sm-btn sm-btn-primary', '+ 1 Check-in');
    plusBtn.type = 'button';
    plusBtn.addEventListener('click', function () {
      state.counterValue += 1;
      renderInteractive();
      if (canWrite()) {
        saveEntry(buildPrimaryValues('Check-in #' + state.counterValue, state.counterValue));
      }
    });
    row.appendChild(minusBtn);
    row.appendChild(plusBtn);
    panel.appendChild(row);
    host.appendChild(panel);
  }

  function renderCrudForm(host) {
    if (!canWrite() || CFG.fields.length === 0) return;
    var form = document.createElement('form');
    form.className = 'sm-panel';
    var row = el('div', 'sm-row');
    var inputMap = {};

    CFG.fields.slice(0, 4).forEach(function (fld) {
      var wrap = el('div', 'sm-field');
      wrap.appendChild(el('label', 'sm-label', fld.label));
      var input;
      if (fld.options && fld.options.length > 0) {
        input = el('select', 'sm-select');
        fld.options.forEach(function (opt) {
          var o = document.createElement('option');
          o.value = opt;
          o.textContent = opt;
          input.appendChild(o);
        });
      } else {
        input = el('input', 'sm-input');
        input.type = fld.type === 'number' || fld.type === 'currency' ? 'number' : fld.type === 'date' ? 'date' : 'text';
        input.placeholder = fld.label;
        if (fld.required) input.required = true;
      }
      inputMap[fld.id] = { fld: fld, input: input };
      wrap.appendChild(input);
      row.appendChild(wrap);
    });

    form.appendChild(row);
    var actions = el('div', 'sm-row');
    var submitBtn = el('button', 'sm-btn sm-btn-primary', 'Add entry');
    submitBtn.type = 'submit';
    actions.appendChild(submitBtn);

    if (CFG.capabilities.indexOf('request_action') !== -1) {
      var reqBtn = el('button', 'sm-btn', 'Suggest update');
      reqBtn.type = 'button';
      reqBtn.addEventListener('click', async function () {
        if (!window.__spaceMango || typeof window.__spaceMango.requestAction !== 'function') return;
        setStatus('Requesting confirmation…');
        try {
          var res = await window.__spaceMango.requestAction({
            requestId: 'req_' + Date.now(),
            title: 'Update ' + CFG.title,
            summary: 'Apply interactive card action on ' + (CFG.entityLabel || CFG.title),
            actionKind: 'widget_update',
            payload: { entityId: CFG.primaryEntityId, count: state.records.length }
          });
          setStatus(res && res.status ? 'Status: ' + res.status : 'Done');
        } catch (err) {
          setStatus(err && err.message ? err.message : 'Action cancelled');
        }
      });
      actions.appendChild(reqBtn);
    }

    form.appendChild(actions);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var values = {};
      Object.keys(inputMap).forEach(function (fid) {
        var item = inputMap[fid];
        var raw = item.input.value;
        if (raw === '' || raw === null || raw === undefined) return;
        values[fid] = item.fld.type === 'number' || item.fld.type === 'currency' ? Number(raw) : raw;
        if (!item.fld.options) item.input.value = '';
      });
      saveEntry(values);
    });
    host.appendChild(form);
  }

  function renderInteractive() {
    var host = document.getElementById('sm-interactive');
    if (!host) return;
    host.textContent = '';
    if (CFG.mode === 'timer') renderTimer(host);
    else if (CFG.mode === 'calculator') renderCalculator(host);
    else if (CFG.mode === 'counter') renderCounter(host);
    else renderCrudForm(host);
  }

  async function boot() {
    renderInteractive();
    renderRecords();

    if (window.__spaceMango && typeof window.__spaceMango.onThemeChanged === 'function') {
      window.__spaceMango.onThemeChanged(applyThemeTokens);
    }
    if (window.__spaceMango && typeof window.__spaceMango.onRecordsUpdated === 'function') {
      window.__spaceMango.onRecordsUpdated(function (payload) {
        if (!payload || !payload.entityId || payload.entityId === CFG.primaryEntityId) {
          refreshRecords();
        }
      });
    }
    if (window.__spaceMango && typeof window.__spaceMango.listRecords === 'function' && CFG.primaryEntityId) {
      await refreshRecords();
    }
    if (window.__spaceMango && typeof window.__spaceMango.ready === 'function') {
      window.__spaceMango.ready();
    }
  }

  boot();
})();
</script>
</body>
</html>`;
}

function buildLlmSystemPrompt() {
  return [
    'You generate a single self-contained HTML5 document for an interactive Space Mango Card.',
    'Output ONLY raw HTML (starting with <!doctype html>). Do NOT wrap in markdown code fences.',
    'Use Space Mango CSS custom properties with warm cream defaults:',
    'var(--sm-bg, #FAF7F0), var(--sm-surface, #FFFFFF), var(--sm-surface-subtle, #F5EFEB), var(--sm-ink, #0F1D3A), var(--sm-ink-muted, #53627A), var(--sm-border, #E4DED2), var(--sm-accent, #FF8A00).',
    'Bridge API available on window.__spaceMango:',
    '- window.__spaceMango.ready() — MUST be called once initial render finishes.',
    '- window.__spaceMango.listRecords({ entityId }) -> Promise<Array<{ id, values }>>',
    '- window.__spaceMango.createRecord({ entityId, values }) -> Promise<{ status, record }>',
    '- window.__spaceMango.updateRecord({ entityId, recordId, values, expectedVersion })',
    '- window.__spaceMango.deleteRecord({ entityId, recordId })',
    '- window.__spaceMango.onRecordsUpdated(cb)',
    '- window.__spaceMango.onThemeChanged(cb)',
    '- window.__spaceMango.requestAction({ requestId, title, summary, actionKind, payload })',
    'STRICT SECURITY RULES — NEVER use any of the following:',
    'fetch(, XMLHttpRequest, WebSocket, EventSource, navigator.sendBeacon, window.open(, document.cookie, localStorage, sessionStorage, indexedDB, eval(, new Function, <script src=, <link rel=, <iframe, <object, <embed, javascript:.',
    'Keep HTML <= 60 KiB. Use plain consumer-friendly English copy only (zero technical jargon).',
  ].join('\n');
}

/**
 * Synthesizes an interactive Tier-B custom Card HTML bundle via OpenRouter when
 * configured, validating output through `validateCustomWidgetHtml` and falling
 * back deterministically to a high-craft interactive widget when offline or invalid.
 */
export async function synthesizeCustomWidget({
  prompt = '',
  title = '',
  entities = {},
  boundEntityIds = [],
  theme = 'cream',
  capabilities = ['read', 'write', 'request_action'],
  signal = null,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const widgetId = `wdg_${crypto.randomBytes(6).toString('hex')}`;
  const resolvedTitle = deriveWidgetTitle(prompt, title);
  const safeEntities = entities && typeof entities === 'object' ? entities : {};
  const entityKeys = Object.keys(safeEntities);

  const resolvedBoundEntityIds =
    Array.isArray(boundEntityIds) && boundEntityIds.length > 0
      ? boundEntityIds.filter((id) => typeof id === 'string' && id.trim())
      : entityKeys.slice(0, 3);

  const rawCaps = Array.isArray(capabilities)
    ? capabilities.filter((c) => ALLOWED_CAPABILITIES.has(c))
    : [];
  const resolvedCapabilities = rawCaps.length > 0 ? [...new Set(rawCaps)] : ['read', 'write', 'request_action'];

  const cfg = resolveV3LlmConfig(env);
  let finalHtml = null;

  if (cfg.configured && !signal?.aborted) {
    try {
      const timeoutSig = AbortSignal.timeout(22_000);
      const reqSignal =
        signal && typeof AbortSignal.any === 'function'
          ? AbortSignal.any([signal, timeoutSig])
          : signal || timeoutSig;

      const schemaSummary = resolvedBoundEntityIds
        .filter((eid) => safeEntities[eid])
        .map((eid) => ({
          entityId: eid,
          label: safeEntities[eid].label || eid,
          fields: safeEntities[eid].fields || {},
        }));

      const userMessage = [
        `Title: ${resolvedTitle}`,
        `Theme: ${typeof theme === 'string' ? theme : theme?.preset || 'cream'}`,
        `Capabilities: ${resolvedCapabilities.join(', ')}`,
        `Bound entities: ${JSON.stringify(schemaSummary)}`,
        `User request: ${String(prompt || resolvedTitle).slice(0, 1500)}`,
      ].join('\n');

      const response = await fetchImpl(OPENROUTER_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${cfg.apiKey}`,
          'HTTP-Referer': 'https://spacemango.ai',
          'X-Title': 'Space Mango Widget Builder',
        },
        body: JSON.stringify({
          model: cfg.model,
          messages: [
            { role: 'system', content: buildLlmSystemPrompt() },
            { role: 'user', content: userMessage },
          ],
          temperature: 0.25,
          max_tokens: 3200,
          ...(String(cfg.model).endsWith(':free') ? { reasoning: { enabled: false } } : {}),
        }),
        signal: reqSignal,
      });

      if (response.ok) {
        const data = await response.json().catch(() => null);
        const content = data?.choices?.[0]?.message?.content || '';
        const candidateHtml = extractHtmlFromModelText(content);
        const validation = validateCustomWidgetHtml(candidateHtml);
        const hasBridgeHook = candidateHtml.includes('__spaceMango') && candidateHtml.includes('ready');
        const hasEntityHook = resolvedBoundEntityIds.length === 0 || candidateHtml.includes('listRecords');
        if (validation.valid && hasBridgeHook && hasEntityHook) {
          finalHtml = candidateHtml;
        }
      }
    } catch {
      // Fall back cleanly to deterministic builder on network error, timeout, or abort
    }
  }

  if (!finalHtml) {
    finalHtml = buildDeterministicWidgetHtml({
      prompt,
      title: resolvedTitle,
      entities: safeEntities,
      boundEntityIds: resolvedBoundEntityIds,
      theme,
      capabilities: resolvedCapabilities,
    });
    const fallbackValidation = validateCustomWidgetHtml(finalHtml);
    if (!fallbackValidation.valid) {
      throw new Error(`Fallback widget HTML failed validation: ${fallbackValidation.errors.join('; ')}`);
    }
  }

  return {
    widgetId,
    title: resolvedTitle,
    version: 1,
    html: finalHtml,
    heightMode: 'auto',
    minHeightPx: 260,
    maxHeightPx: 860,
    boundEntityIds: resolvedBoundEntityIds,
    capabilities: resolvedCapabilities,
    previewSummary: `${resolvedTitle}${resolvedBoundEntityIds.length ? ` · connected to ${resolvedBoundEntityIds.length} data list${resolvedBoundEntityIds.length > 1 ? 's' : ''}` : ''}`,
  };
}
