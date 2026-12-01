import { authenticatedFetch } from "../../auth/client"

export type RelationLinkItem = {
  id: string
  spaceId: string
  sourceEntityId: string
  sourceRecordId: string
  fieldId: string
  targetEntityId: string
  targetRecordId: string
  createdBy: string
  createdAt: string
  sourceSummary?: Record<string, unknown>
  targetSummary?: Record<string, unknown>
}

export type AttachmentItem = {
  id: string
  spaceId: string
  entityId: string
  recordId: string
  fieldId: string
  filename: string
  mimeType: string
  sizeBytes: number
  sha256: string
  status: string
  isInlinePreviewable: boolean
  uploadedBy: string
  createdAt: string
  signedUrl: string
  signedUrlExpiresAt: string
}

export type RecordActivityItem = {
  id: string
  kind: "comment" | "audit"
  recordId: string
  actorUserId: string
  actorName?: string
  body?: string
  moderationStatus?: "visible" | "hidden"
  action?: string
  metadata?: Record<string, unknown>
  createdAt: string
}

export type DueReviewItem = {
  record: {
    id: string
    entityId: string
    values: Record<string, unknown>
    record_version?: number
  }
  schedule: {
    id: string | null
    scheduleVersion: number
    intervalDays: number
    easeFactor: number
    repetitions: number
    dueAtUtc: string
    lastReviewedAtUtc: string | null
    version: number
  }
}

export type TimeSessionItem = {
  id: string
  spaceId: string
  entityId: string
  recordId: string | null
  actorUserId: string
  status: "active" | "stopped"
  startedAtUtc: string
  stoppedAtUtc: string | null
  elapsedSeconds: number
  correctionSeconds: number | null
  correctionNote: string | null
  correctedBy: string | null
  version: number
  updatedAt: string
}

export type CalendarOccurrenceItem = {
  occurrenceKey: string
  scheduledAtUtc: string
  timezone: string
  isOverride: boolean
  overrideValues: Record<string, unknown> | null
  ruleId: string
  recordId: string
  entityId: string
  rrule: string
}

export type ReminderItem = {
  id: string
  spaceId: string
  entityId: string
  recordId: string
  remindAtUtc: string
  status: "scheduled" | "delivered" | "cancelled"
  optIn: boolean
}

export type RuntimeRunItem = {
  id: string
  spaceId: string
  artifactId: string
  artifactVersion: number
  baseRevisionId: string
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled" | "timed_out"
  outputJson: Record<string, unknown> | null
  diffJson: { summary?: string; blocks?: unknown[]; metrics?: unknown[] } | null
  diffHash: string | null
  approvalStatus: "none" | "pending" | "approved" | "consumed" | "rejected"
  errorCode: string | null
  errorMessage: string | null
  createdAt: string
  finishedAt: string | null
}

async function v3ExtFetch<T>(
  path: string,
  init: { method?: "GET" | "POST" | "DELETE"; body?: unknown } = {},
  actorId?: string,
): Promise<T> {
  const headers = new Headers()
  if (init.body !== undefined) headers.set("content-type", "application/json")
  if (actorId) headers.set("x-space-mango-actor", actorId)
  const res = await authenticatedFetch(path, {
    method: init.method ?? "GET",
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: "same-origin",
  })
  const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    const msg =
      typeof payload.message === "string" && payload.message.trim()
        ? payload.message
        : `Request failed (${res.status})`
    throw new Error(msg)
  }
  return payload as T
}

// #7 Relations
export function listRecordLinksApi(spaceId: string, sourceRecordId: string, actorId?: string) {
  const q = new URLSearchParams({ sourceRecordId, limit: "50" })
  return v3ExtFetch<{ links: RelationLinkItem[] }>(`/api/v3/spaces/${encodeURIComponent(spaceId)}/relations?${q}`, {}, actorId)
}

export function createRecordLinkApi(
  spaceId: string,
  payload: { sourceRecordId: string; fieldId: string; targetRecordId: string },
  actorId?: string,
) {
  return v3ExtFetch<{ link: RelationLinkItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/relations`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function deleteRecordLinkApi(spaceId: string, linkId: string, actorId?: string) {
  return v3ExtFetch<{ deleted: boolean }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/relations/${encodeURIComponent(linkId)}`,
    { method: "DELETE" },
    actorId,
  )
}

// #8 Attachments
export function listRecordAttachmentsApi(spaceId: string, recordId: string, actorId?: string) {
  return v3ExtFetch<{ attachments: AttachmentItem[]; spaceQuotaUsedBytes: number; spaceQuotaMaxBytes: number }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/records/${encodeURIComponent(recordId)}/attachments`,
    {},
    actorId,
  )
}

export function uploadRecordAttachmentApi(
  spaceId: string,
  recordId: string,
  payload: { filename: string; mimeType: string; contentBase64: string; fieldId?: string },
  actorId?: string,
) {
  return v3ExtFetch<{ attachment: AttachmentItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/records/${encodeURIComponent(recordId)}/attachments`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function deleteRecordAttachmentApi(spaceId: string, attachmentId: string, actorId?: string) {
  return v3ExtFetch<{ deleted: boolean }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { method: "DELETE" },
    actorId,
  )
}

// #10 Recurrence & Reminders
export function listCalendarOccurrencesApi(
  spaceId: string,
  params: { rangeStartUtc: string; rangeEndUtc: string; entityId?: string },
  actorId?: string,
) {
  const q = new URLSearchParams({
    rangeStartUtc: params.rangeStartUtc,
    rangeEndUtc: params.rangeEndUtc,
    ...(params.entityId ? { entityId: params.entityId } : {}),
  })
  return v3ExtFetch<{ occurrences: CalendarOccurrenceItem[] }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/calendar/rules?${q}`,
    {},
    actorId,
  )
}

export function upsertCalendarRuleApi(
  spaceId: string,
  payload: {
    entityId: string
    recordId: string
    rrule?: string
    timezone?: string
    dtstartUtc?: string
    editScope?: "series" | "one"
    occurrenceKey?: string
    cancelOccurrence?: boolean
  },
  actorId?: string,
) {
  return v3ExtFetch<{ rule: Record<string, unknown> }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/calendar/rules`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function listRemindersApi(spaceId: string, actorId?: string) {
  return v3ExtFetch<{ reminders: ReminderItem[] }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/reminders`,
    {},
    actorId,
  )
}

export function scheduleReminderApi(
  spaceId: string,
  payload: { entityId: string; recordId: string; remindAtUtc: string; optIn: boolean; idempotencyKey?: string },
  actorId?: string,
) {
  return v3ExtFetch<{ reminder: ReminderItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/reminders`,
    { method: "POST", body: payload },
    actorId,
  )
}

// #13 Record Activity & Comments
export function listRecordActivityApi(spaceId: string, recordId: string, cursor?: string | null, actorId?: string) {
  const q = new URLSearchParams({ limit: "20", ...(cursor ? { cursor } : {}) })
  return v3ExtFetch<{ items: RecordActivityItem[]; nextCursor: string | null }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/records/${encodeURIComponent(recordId)}/activity?${q}`,
    {},
    actorId,
  )
}

export function addRecordCommentApi(spaceId: string, recordId: string, body: string, actorId?: string) {
  return v3ExtFetch<{ comment: RecordActivityItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/records/${encodeURIComponent(recordId)}/comments`,
    { method: "POST", body: { body } },
    actorId,
  )
}

// #15 Spaced Review
export function listDueReviewsApi(spaceId: string, entityId?: string, offset = 0, actorId?: string) {
  const q = new URLSearchParams({ limit: "15", offset: String(offset), ...(entityId ? { entityId } : {}) })
  return v3ExtFetch<{ items: DueReviewItem[]; totalDue: number; hasMore: boolean }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/reviews/due?${q}`,
    {},
    actorId,
  )
}

export function rateReviewRecordApi(
  spaceId: string,
  recordId: string,
  rating: 1 | 2 | 3 | 4,
  expectedVersion?: number,
  actorId?: string,
) {
  return v3ExtFetch<{ schedule: DueReviewItem["schedule"] }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/reviews/${encodeURIComponent(recordId)}/rate`,
    { method: "POST", body: { rating, expectedVersion } },
    actorId,
  )
}

// #16 Time Tracking
export function listTimeSessionsApi(spaceId: string, actorId?: string) {
  return v3ExtFetch<{ sessions: TimeSessionItem[]; activeSession: TimeSessionItem | null }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/time-sessions`,
    {},
    actorId,
  )
}

export function startTimeSessionApi(
  spaceId: string,
  payload: { entityId?: string; recordId?: string | null; idempotencyKey?: string },
  actorId?: string,
) {
  return v3ExtFetch<{ session: TimeSessionItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/time-sessions`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function stopTimeSessionApi(
  spaceId: string,
  sessionId: string,
  payload: { idempotencyKey?: string } = {},
  actorId?: string,
) {
  return v3ExtFetch<{ session: TimeSessionItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/time-sessions/${encodeURIComponent(sessionId)}/stop`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function correctTimeSessionApi(
  spaceId: string,
  sessionId: string,
  payload: { correctionSeconds: number; correctionNote: string; expectedVersion: number },
  actorId?: string,
) {
  return v3ExtFetch<{ session: TimeSessionItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/time-sessions/${encodeURIComponent(sessionId)}/correct`,
    { method: "POST", body: payload },
    actorId,
  )
}

// #17-#20 App-Private Python Runtime (Owner/Editor only)
export function listRuntimeRunsApi(spaceId: string, actorId?: string) {
  return v3ExtFetch<{ runs: RuntimeRunItem[] }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/runtime/runs`,
    {},
    actorId,
  )
}

export function executeRuntimeRunApi(
  spaceId: string,
  payload: { name: string; sourceCode: string; idempotencyKey?: string },
  actorId?: string,
) {
  return v3ExtFetch<{ run: RuntimeRunItem; approvalToken?: string; diffHash?: string }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/runtime/runs`,
    { method: "POST", body: payload },
    actorId,
  )
}

export function cancelRuntimeRunApi(spaceId: string, runId: string, actorId?: string) {
  return v3ExtFetch<{ run: RuntimeRunItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/runtime/runs/${encodeURIComponent(runId)}/cancel`,
    { method: "POST", body: {} },
    actorId,
  )
}

export function promoteRuntimeRunApi(
  spaceId: string,
  runId: string,
  payload: { diffHash: string; approvalToken?: string },
  actorId?: string,
) {
  return v3ExtFetch<{ promoted: boolean; run: RuntimeRunItem }>(
    `/api/v3/spaces/${encodeURIComponent(spaceId)}/runtime/runs/${encodeURIComponent(runId)}/promote`,
    { method: "POST", body: payload },
    actorId,
  )
}
