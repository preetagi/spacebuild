import { z } from 'zod';
import { tool } from 'ai';

const MAX_OUTPUT_BYTES = 4096; // Hard <= 4 KiB cap

const WRITE_INTENT_PATTERN = /\b(create|update|delete|remove|insert|upsert|patch|post|put|send|write|modify|archive)\b/i;

const GENERIC_READ_OPERATIONS = new Set(['', 'read', 'list', 'search']);

const DEFAULT_CONNECTOR_OPERATIONS = Object.freeze({
  google: 'google_calendar.list',
  slack: 'slack.conversations.list',
  notion: 'notion.search',
  linear: 'linear.issues.list',
  github: 'github.repositories.list',
  dropbox: 'dropbox.files.list',
  trello: 'trello.boards.list',
  'google-drive': 'google_drive.files.list',
  'microsoft-365': 'microsoft365.calendar.list',
  airtable: 'airtable.bases.list',
  hubspot: 'hubspot.contacts.list',
  zoom: 'zoom.meetings.list',
  jira: 'jira.issues.search',
});

const ITEM_COLLECTION_KEYS = Object.freeze([
  'items',
  'repositories',
  'entries',
  'boards',
  'files',
  'events',
  'bases',
  'contacts',
  'meetings',
  'issues',
  'channels',
  'results',
  'rows',
  'records',
  'tasks',
  'data',
]);

function getNestedValue(obj, path) {
  if (!obj || typeof obj !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, path)) return obj[path];
  if (!path.includes('.')) return undefined;
  let cur = obj;
  for (const part of path.split('.')) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = cur[part];
  }
  return cur;
}

/** Applies an optional `SpaceQueryConnectorSource.fieldMap` (`sourceKey -> targetFieldId`). */
export function applyFieldMap(items, fieldMap) {
  if (!Array.isArray(items)) return [];
  if (!fieldMap || typeof fieldMap !== 'object' || Object.keys(fieldMap).length === 0) {
    return items;
  }
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return item;
    const mapped = {};
    for (const [sourceKey, targetFieldId] of Object.entries(fieldMap)) {
      if (typeof targetFieldId !== 'string' || !targetFieldId) continue;
      const val = getNestedValue(item, sourceKey);
      if (val !== undefined) {
        mapped[targetFieldId] = val;
      }
    }
    return mapped;
  });
}

/** Normalizes heterogeneous adapter responses into `{ items, data }`. */
export function normalizeConnectorItems(raw) {
  if (Array.isArray(raw)) {
    return { items: raw, data: null };
  }
  if (raw && typeof raw === 'object') {
    for (const key of ITEM_COLLECTION_KEYS) {
      if (Array.isArray(raw[key])) {
        return { items: raw[key], data: null };
      }
    }
    return { items: [], data: raw };
  }
  return { items: [], data: raw ?? null };
}

async function runWithSignal(fn, signal) {
  if (!signal) return fn();
  if (signal.aborted) {
    throw (
      signal.reason ??
      Object.assign(new Error('Connector timed out.'), {
        name: 'TimeoutError',
        status: 504,
        code: 'TRANSITION_TIMEOUT',
      })
    );
  }
  let onAbort;
  try {
    return await Promise.race([
      fn(),
      new Promise((_, reject) => {
        onAbort = () =>
          reject(
            signal.reason ??
              Object.assign(new Error('Connector timed out.'), {
                name: 'TimeoutError',
                status: 504,
                code: 'TRANSITION_TIMEOUT',
              })
          );
        signal.addEventListener('abort', onAbort, { once: true });
      }),
    ]);
  } finally {
    if (onAbort) {
      signal.removeEventListener('abort', onAbort);
    }
  }
}

export function capOutputTo4KiB(payload) {
  const clone = structuredClone(payload);
  const measure = (obj) => Buffer.byteLength(JSON.stringify(obj), 'utf8');

  if (measure(clone) <= MAX_OUTPUT_BYTES) {
    return clone;
  }

  // Progressively trim items array if present
  if (Array.isArray(clone.items)) {
    while (clone.items.length > 0 && measure(clone) > MAX_OUTPUT_BYTES) {
      clone.items.pop();
      clone.truncated = true;
    }
  }

  // Trim any string fields on remaining data/message
  if (measure(clone) > MAX_OUTPUT_BYTES && typeof clone.data === 'string') {
    clone.data = clone.data.slice(0, 1500);
    clone.truncated = true;
  }

  if (measure(clone) > MAX_OUTPUT_BYTES && clone.data && typeof clone.data === 'object') {
    clone.data = { summary: String(JSON.stringify(clone.data)).slice(0, 1500) };
    clone.truncated = true;
  }

  while (measure(clone) > MAX_OUTPUT_BYTES && typeof clone.message === 'string' && clone.message.length > 64) {
    clone.message = `${clone.message.slice(0, Math.floor(clone.message.length / 2))}…`;
    clone.truncated = true;
  }

  return clone;
}

export async function execQueryConnector({
  actor,
  principal = null,
  connectorPool = null,
  connectors = [],
  collector,
  args,
  toolUseId = 'tu_connector',
  capOutput = true,
  throwOnError = false,
  signal = null,
}) {
  const connectorId = String(args?.connectorId || '').trim().toLowerCase();
  const rawOperation = String(args?.operation || 'read').trim();
  const operation = rawOperation.toLowerCase();
  const query = String(args?.query || '').trim();
  const callerPrincipal = principal || actor;
  const maybeCap = (payload) => (capOutput ? capOutputTo4KiB(payload) : payload);

  // Enforce read-only boundary: refuse direct writes without propose_action confirmation
  if (
    args?.writeIntent === true ||
    WRITE_INTENT_PATTERN.test(operation) ||
    (args?.action && WRITE_INTENT_PATTERN.test(String(args.action)))
  ) {
    const blocked = {
      ok: false,
      connectorId,
      requiresConfirmation: true,
      error: 'WRITE_REQUIRES_PROPOSE_ACTION',
      message: 'External connector writes require your explicit confirmation via propose_action first.',
    };
    if (collector?.emittedBlocks) {
      collector.emittedBlocks.push({
        type: 'tool_result',
        toolUseId,
        toolName: 'query_connector',
        status: 'blocked',
        summary: blocked.message,
      });
    }
    return blocked;
  }

  let statusInfo = null;
  let adapter = null;

  if (connectorPool && callerPrincipal) {
    try {
      statusInfo = connectorPool.status(callerPrincipal, connectorId);
      if (statusInfo?.connected) {
        adapter = connectorPool.adapter(callerPrincipal, connectorId);
      }
    } catch (err) {
      if (throwOnError) throw err;
      return maybeCap({
        ok: false,
        connectorId,
        status: err?.status || err?.statusCode || 503,
        error: err?.code || 'CONNECTOR_UNAVAILABLE',
        message: err?.message || `Could not access ${connectorId} for your account.`,
      });
    }
  } else {
    statusInfo = (connectors || []).find((c) => c.id === connectorId) || null;
  }

  if (!statusInfo) {
    if (throwOnError) {
      throw Object.assign(new Error(`The "${connectorId}" connector is not available.`), {
        status: 404,
        code: 'CONNECTOR_NOT_FOUND',
      });
    }
    return maybeCap({
      ok: false,
      connectorId,
      status: 404,
      error: 'CONNECTOR_NOT_FOUND',
      message: `The "${connectorId}" connector is not available.`,
    });
  }

  if (!statusInfo.connected) {
    const msg = `${statusInfo.name || connectorId} is not connected for your account yet. Connect it in Space → Connected Tools.`;
    return maybeCap({
      ok: true,
      connectorId,
      connected: false,
      capabilities: statusInfo.capabilities || [],
      items: [],
      message: msg,
    });
  }

  let data = null;
  let items = [];
  if (adapter && operation !== 'status') {
    const inputParams = {
      ...(args?.params && typeof args.params === 'object' && !Array.isArray(args.params) ? args.params : {}),
      ...(query ? { query } : {}),
      operation: rawOperation || 'read',
      limit: Number.isFinite(Number(args?.limit)) && Number(args.limit) > 0 ? Number(args.limit) : 20,
    };

    try {
      let raw;
      let invoked = false;

      if (typeof adapter.execute === 'function') {
        const capabilities = Array.isArray(statusInfo.capabilities) ? statusInfo.capabilities : [];
        const defaultOp =
          DEFAULT_CONNECTOR_OPERATIONS[connectorId] ||
          capabilities.find((cap) => !WRITE_INTENT_PATTERN.test(cap)) ||
          rawOperation;
        const targetOp = GENERIC_READ_OPERATIONS.has(operation)
          ? (capabilities.includes(defaultOp)
              ? defaultOp
              : capabilities.find((cap) => !WRITE_INTENT_PATTERN.test(cap)) || defaultOp)
          : rawOperation;
        raw = await runWithSignal(() => adapter.execute(targetOp, inputParams), signal);
        invoked = true;
      } else if (
        typeof adapter.listCalendarEvents === 'function' ||
        typeof adapter.listTasks === 'function'
      ) {
        if (
          (operation === 'google_tasks.list' || /\btask/i.test(operation)) &&
          typeof adapter.listTasks === 'function'
        ) {
          raw = await runWithSignal(() => adapter.listTasks(inputParams), signal);
          invoked = true;
        } else if (typeof adapter.listCalendarEvents === 'function') {
          raw = await runWithSignal(() => adapter.listCalendarEvents(inputParams), signal);
          invoked = true;
        } else if (typeof adapter.listTasks === 'function') {
          raw = await runWithSignal(() => adapter.listTasks(inputParams), signal);
          invoked = true;
        }
      } else {
        const readMethod = ['read', 'search', 'list', 'listEvents', 'listFiles', 'listMessages', 'query'].find(
          (m) => typeof adapter[m] === 'function'
        );
        if (readMethod) {
          raw = await runWithSignal(() => adapter[readMethod](inputParams), signal);
          invoked = true;
        }
      }

      if (invoked) {
        const normalized = normalizeConnectorItems(raw);
        items = applyFieldMap(normalized.items, args?.fieldMap);
        data = normalized.data;
      }
    } catch (err) {
      if (throwOnError) throw err;
      const errStatus = err?.status || err?.statusCode || 502;
      return maybeCap({
        ok: false,
        connectorId,
        status: errStatus,
        error:
          err?.code ||
          (errStatus === 403 ? 'CONNECTOR_FORBIDDEN' : err?.name === 'TimeoutError' ? 'TRANSITION_TIMEOUT' : 'CONNECTOR_FAILED'),
        message: err?.message || `Could not read from ${statusInfo.name || connectorId}.`,
      });
    }
  }

  const out = maybeCap({
    ok: true,
    connectorId,
    connected: true,
    capabilities: statusInfo.capabilities || [],
    items,
    data,
    truncated: false,
    message: items.length > 0
      ? `Retrieved ${items.length} item${items.length === 1 ? '' : 's'} from ${statusInfo.name || connectorId}.`
      : `${statusInfo.name || connectorId} is connected and ready.`,
  });

  if (collector?.emittedBlocks) {
    collector.emittedBlocks.push({
      type: 'tool_result',
      toolUseId,
      toolName: 'query_connector',
      status: 'completed',
      summary: out.message,
    });
  }

  return out;
}

export function createQueryConnectorTool(ctx) {
  return tool({
    description:
      'Read-only lookup across the user’s own connected external tools (such as Google Calendar or Drive). Never mutates external data.',
    inputSchema: z.object({
      connectorId: z.string().min(1).describe('Connector ID, e.g. "google", "slack", "notion", "github".'),
      operation: z.enum(['status', 'list', 'search', 'read']).default('read').describe('Read-only operation.'),
      query: z.string().optional().describe('Optional filter or search query.'),
      writeIntent: z.boolean().optional().describe('Set true if attempting a write (will be refused without confirmation).'),
    }),
    execute: async (args, opts) =>
      execQueryConnector({ ...ctx, args, toolUseId: opts?.toolCallId || 'tu_connector' }),
  });
}
