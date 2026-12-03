/**
 * Space Mango V4.1 Privacy-Safe Product Telemetry Client (V41-11)
 *
 * Batches allow-listed §7.5.D non-PII events and flushes every 5s or on pagehide.
 * Zero third-party analytics SDKs; zero PII or user record values.
 */

export const PRODUCT_EVENT_NAMES = [
  'prompt_submitted',
  'space_build_dispatched',
  'space_ready',
  'first_record_added',
  'returned_d1',
  'returned_d7',
  'share_link_created',
  'remix_completed',
  'build_failed',
  'build_cancelled',
  'diff_draft_discarded',
  'decision_confirmed',
  'decision_cancelled',
  'widget_rejected_by_validator',
  'rate_limited_shown',
  'retry_clicked',
  'record_saved',
  'doc_saved',
  'poll_voted',
  'widget_action_run',
] as const;

export type ProductEventName = (typeof PRODUCT_EVENT_NAMES)[number];

export interface AllowedTelemetryProps {
  spaceId?: string;
  cardId?: string;
  cardCount?: number;
  entityCount?: number;
  durationMs?: number;
  latencyMs?: number;
  errorCode?: string;
  modelUsed?: string;
  fallbackCount?: number;
  source?: string;
  viewType?: string;
  actionKind?: string;
  retryAfterSeconds?: number;
  budgetExceeded?: boolean;
  offline?: boolean;
}

const ALLOWED_PROP_KEYS = new Set<keyof AllowedTelemetryProps>([
  'spaceId',
  'cardId',
  'cardCount',
  'entityCount',
  'durationMs',
  'latencyMs',
  'errorCode',
  'modelUsed',
  'fallbackCount',
  'source',
  'viewType',
  'actionKind',
  'retryAfterSeconds',
  'budgetExceeded',
  'offline',
]);

export interface QueuedTelemetryEvent {
  event_name: ProductEventName;
  space_id: string | null;
  props_json: AllowedTelemetryProps;
  client_ts: string;
}

const TELEMETRY_ENDPOINT = '/api/v3/telemetry/events';
const FLUSH_INTERVAL_MS = 5_000;
const MAX_BATCH_SIZE = 20;
const RETENTION_STORAGE_PREFIX = 'space_mango_retention_v1:';
const DAY_MS = 24 * 60 * 60 * 1000;

let queue: QueuedTelemetryEvent[] = [];
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let telemetryEnabled = true;
let listenersBound = false;

function sanitizeProps(props?: AllowedTelemetryProps): AllowedTelemetryProps {
  if (!props || typeof props !== 'object') return {};
  const clean: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(props)) {
    if (!ALLOWED_PROP_KEYS.has(key as keyof AllowedTelemetryProps)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      clean[key] = typeof value === 'string' ? value.slice(0, 128) : value;
    }
  }
  return clean as AllowedTelemetryProps;
}

function clearFlushTimer() {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
}

function bindLifecycleListeners() {
  if (listenersBound || typeof window === 'undefined') return;
  listenersBound = true;

  window.addEventListener('pagehide', () => {
    void flushTelemetry({ useBeacon: true });
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        void flushTelemetry({ useBeacon: true });
      }
    });
  }
}

export function setTelemetryEnabled(enabled: boolean): void {
  telemetryEnabled = Boolean(enabled);
  if (!telemetryEnabled) {
    queue = [];
    clearFlushTimer();
  }
}

export function getQueuedTelemetryCount(): number {
  return queue.length;
}

export async function flushTelemetry(options: { useBeacon?: boolean } = {}): Promise<void> {
  clearFlushTimer();
  if (!telemetryEnabled || queue.length === 0) return;

  const batch = queue.splice(0, MAX_BATCH_SIZE);
  const payload = JSON.stringify({ events: batch });

  if (queue.length > 0) {
    flushTimer = setTimeout(() => {
      void flushTelemetry();
    }, FLUSH_INTERVAL_MS);
  }

  try {
    if (
      options.useBeacon &&
      typeof navigator !== 'undefined' &&
      typeof navigator.sendBeacon === 'function'
    ) {
      const blob = new Blob([payload], { type: 'application/json' });
      const sent = navigator.sendBeacon(TELEMETRY_ENDPOINT, blob);
      if (sent) return;
    }

    if (typeof fetch === 'function') {
      await fetch(TELEMETRY_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        keepalive: Boolean(options.useBeacon),
        credentials: 'include',
      });
    }
  } catch {
    // Telemetry is best-effort and must never break user flows.
  }
}

export function track(
  eventName: ProductEventName,
  props?: AllowedTelemetryProps,
  options: { spaceId?: string; immediate?: boolean } = {}
): void {
  if (!telemetryEnabled) return;
  if (!(PRODUCT_EVENT_NAMES as readonly string[]).includes(eventName)) return;

  bindLifecycleListeners();

  const cleanProps = sanitizeProps(props);
  const spaceId = options.spaceId ?? cleanProps.spaceId ?? null;

  queue.push({
    event_name: eventName,
    space_id: spaceId ? String(spaceId) : null,
    props_json: cleanProps,
    client_ts: new Date().toISOString(),
  });

  if (options.immediate || queue.length >= MAX_BATCH_SIZE) {
    void flushTelemetry();
    return;
  }

  if (flushTimer === null) {
    flushTimer = setTimeout(() => {
      void flushTelemetry();
    }, FLUSH_INTERVAL_MS);
  }
}

interface RetentionCohortRecord {
  firstSeenAt: number;
  d1Sent?: boolean;
  d7Sent?: boolean;
}

export interface RetentionStorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
}

/**
 * Emits `returned_d1` and `returned_d7` idempotently once per cohort window
 * using a localStorage first-seen timestamp for the given actorId.
 */
export function trackReturnRetention(
  actorId?: string | null,
  options: { nowMs?: number; storage?: RetentionStorageLike } = {}
): { d1Emitted: boolean; d7Emitted: boolean } {
  const result = { d1Emitted: false, d7Emitted: false };
  if (!telemetryEnabled || typeof actorId !== 'string') return result;

  const trimmedActorId = actorId.trim();
  if (!trimmedActorId) return result;

  const storage =
    options.storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
  if (!storage) return result;

  const nowMs = Number.isFinite(options.nowMs) ? Number(options.nowMs) : Date.now();
  const storageKey = `${RETENTION_STORAGE_PREFIX}${trimmedActorId}`;

  let record: RetentionCohortRecord | null = null;
  try {
    const raw = storage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<RetentionCohortRecord>;
      if (parsed && typeof parsed.firstSeenAt === 'number' && Number.isFinite(parsed.firstSeenAt)) {
        record = {
          firstSeenAt: parsed.firstSeenAt,
          d1Sent: Boolean(parsed.d1Sent),
          d7Sent: Boolean(parsed.d7Sent),
        };
      }
    }
  } catch {
    record = null;
  }

  if (!record) {
    try {
      storage.setItem(
        storageKey,
        JSON.stringify({ firstSeenAt: nowMs, d1Sent: false, d7Sent: false })
      );
    } catch {
      // Ignore storage quota/private-mode errors
    }
    return result;
  }

  const elapsedMs = nowMs - record.firstSeenAt;
  let updated = false;

  if (elapsedMs >= DAY_MS && elapsedMs < 7 * DAY_MS && !record.d1Sent) {
    record.d1Sent = true;
    updated = true;
    result.d1Emitted = true;
    track('returned_d1', { source: 'retention_cohort' });
  }

  if (elapsedMs >= 7 * DAY_MS && !record.d7Sent) {
    record.d7Sent = true;
    updated = true;
    result.d7Emitted = true;
    track('returned_d7', { source: 'retention_cohort' });
  }

  if (updated) {
    try {
      storage.setItem(storageKey, JSON.stringify(record));
    } catch {
      // Ignore storage quota/private-mode errors
    }
  }

  return result;
}

/**
 * Typed bridge for emitting allow-listed Space Mango product actions.
 */
export function trackSpaceAction(
  eventName: ProductEventName,
  props?: AllowedTelemetryProps,
  options?: { spaceId?: string; immediate?: boolean }
): void {
  track(eventName, props, options);
}

/**
 * Emits `first_record_added` on the first row and `record_saved` on subsequent rows,
 * stripping non-allowlisted helper flags before queueing.
 */
export function trackRecordSaved(
  props?: AllowedTelemetryProps & { existingRowCount?: number; isFirstRecord?: boolean },
  options?: { spaceId?: string; immediate?: boolean }
): 'first_record_added' | 'record_saved' {
  const isFirst = Boolean(props?.isFirstRecord) || props?.existingRowCount === 0;
  const eventName = isFirst ? 'first_record_added' : 'record_saved';
  track(eventName, props, options);
  return eventName;
}
