import { z } from 'zod';
import { tool } from 'ai';

const MAX_OUTPUT_BYTES = 4096; // Hard <= 4 KiB cap

const WRITE_INTENT_PATTERN = /\b(create|update|delete|remove|insert|upsert|patch|post|put|send|write|modify|archive)\b/i;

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
}) {
  const connectorId = String(args?.connectorId || '').trim().toLowerCase();
  const operation = String(args?.operation || 'read').trim().toLowerCase();
  const query = String(args?.query || '').trim();
  const callerPrincipal = principal || actor;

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
      return capOutputTo4KiB({
        ok: false,
        connectorId,
        error: err?.code || 'CONNECTOR_UNAVAILABLE',
        message: err?.message || `Could not access ${connectorId} for your account.`,
      });
    }
  } else {
    statusInfo = (connectors || []).find((c) => c.id === connectorId) || null;
  }

  if (!statusInfo) {
    return capOutputTo4KiB({
      ok: false,
      connectorId,
      error: 'CONNECTOR_NOT_FOUND',
      message: `The "${connectorId}" connector is not available.`,
    });
  }

  if (!statusInfo.connected) {
    const msg = `${statusInfo.name || connectorId} is not connected for your account yet. Connect it in Space → Connected Tools.`;
    return capOutputTo4KiB({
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
    const readMethod = ['read', 'search', 'list', 'listEvents', 'listFiles', 'listMessages', 'query']
      .find((m) => typeof adapter[m] === 'function');
    if (readMethod) {
      const raw = await adapter[readMethod]({ query, operation, limit: 20 });
      if (Array.isArray(raw)) {
        items = raw;
      } else if (raw && Array.isArray(raw.items)) {
        items = raw.items;
      } else {
        data = raw;
      }
    }
  }

  const out = capOutputTo4KiB({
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
