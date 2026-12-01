import { authenticatedFetch } from "../../auth/client"
import type { RequestOptions } from "./api"

export type NebulaV5RequestStatus =
  | "queued"
  | "clarifying"
  | "running"
  | "awaiting_confirmation"
  | "committing"
  | "completed"
  | "failed"
  | "conflict"
  | "cancelled"

export type NebulaV5ConfirmationPayload = {
  id: string
  requestId: string
  actionKind: string
  summaryText: string
  spaceId: string | null
  payloadHash?: string
  permissionSnapshotHash?: string
  status?: string
  expiresAt?: string | null
}

export type NebulaV5MemoryCardItem = {
  id: string
  summaryText: string
  ownershipKind?: string
  sourceSpaceId?: string | null
  source?: string
}

export type NebulaV5AgentCard =
  | {
      kind: "memory"
      mode: "saved" | "superseded" | "forgotten" | "recalled"
      items: NebulaV5MemoryCardItem[]
    }
  | {
      kind: "routine"
      actionNeeded?: "enable" | null
      cadenceLabel?: string
      routine: NebulaV5Routine
      lastRunSummary?: string | null
    }
  | {
      kind: "routine_list"
      routines: NebulaV5Routine[]
    }
  | {
      kind: "access"
      mode: "revoked" | "allowed"
      spaceId: string
      spaceTitle: string
      invalidatedContextCount?: number
      pausedRoutinesCount?: number
      ownerShareEnabled?: boolean
      recipientAssistantEnabled?: boolean
    }
  | {
      kind: "connector"
      contract: NebulaV5ConnectorContract
    }

export type NebulaV5RequestResult = {
  reply?: string
  spaceId?: string
  spaceTitle?: string
  createdSpaceId?: string
  reusedSpaceId?: string
  reusedSpaceTitle?: string
  revisionId?: string
  changes?: string[]
  provider?: string
  modelId?: string
  usedBackup?: boolean
  confirmationId?: string
  expiresAt?: string
  confirmation?: NebulaV5ConfirmationPayload
  agentCard?: NebulaV5AgentCard | null
  citations?: Array<{ spaceId: string; title: string; role: string; activeRecords: number }>
  attentionItems?: Array<{
    spaceId: string
    spaceTitle: string
    entityId: string
    recordId: string
    summary: string
  }>
  excludedSpacesCount?: number
  activeMemoryCount?: number
  confirmed?: boolean
  actionKind?: string
  [key: string]: unknown
}

export type NebulaV5Request = {
  id: string
  clientRequestKey: string
  spaceId: string | null
  intent: string
  status: NebulaV5RequestStatus
  promptText: string
  expectedBaseRevisionId?: string | null
  cancelRequested?: boolean
  result?: NebulaV5RequestResult | null
  errorMessage?: string | null
  createdAt: string
  updatedAt: string
}

export type NebulaV5RequestEvent = {
  seq: number
  eventType: string
  stage?: string | null
  payload?: Record<string, unknown>
  createdAt: string
}

export type NebulaV5Job = {
  id: string
  requestId: string
  lane: string
  kind: string
  status: string
  attempt: number
  maxAttempts: number
  errorMessage?: string | null
}

export type NebulaV5SubmitResponse = {
  deduplicated: boolean
  request: NebulaV5Request
  job: NebulaV5Job | null
  events: NebulaV5RequestEvent[]
  latestSeq?: number
}

export type NebulaV5RequestSnapshot = {
  request: NebulaV5Request
  job: NebulaV5Job | null
  events: NebulaV5RequestEvent[]
  latestSeq: number
}

export type NebulaV5ContextItem = {
  id: string
  sourceSpaceId: string | null
  sourceRecordId: string | null
  ownershipKind: string
  summaryText: string
  provenance?: Record<string, unknown>
  status: string
  createdAt: string
  updatedAt: string
}

export type NebulaV5Routine = {
  id: string
  spaceId: string | null
  name: string
  purpose: string
  scheduleExpr: string
  timezone: string
  notificationChannel: string
  enabled: boolean
  lastRunAt: string | null
  nextRunAt?: string | null
  createdAt?: string
  updatedAt: string
}

export type NebulaV5Grant = {
  spaceId: string
  ownerUserId: string
  recipientUserId: string
  ownerShareEnabled: boolean
  recipientAssistantEnabled: boolean
  revokedAt?: string | null
  updatedAt?: string
}

export type NebulaV5ConnectorContract = {
  contractVersion: string
  credentialsInModelContext: boolean
  writeApprovalPolicy: string
  firstExternalExtension: {
    id: string
    name: string
    phase: string
    modes: string[]
    futureApprovedWriteScopes: string[]
    scopes: string[]
    capabilities: string[]
    supportsRevocation: boolean
    supportsReconnect: boolean
  }
  supportedActions: string[]
  activePrimaryProvider?: string
}

function buildHeaders(options?: RequestOptions, extra?: Record<string, string>): HeadersInit {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(extra ?? {}),
  }
  if (options?.actorId) {
    headers["x-space-mango-actor"] = options.actorId
  }
  return headers
}

async function readJson<T>(res: Response): Promise<T> {
  const payload = await res.json().catch(() => null)
  if (!res.ok) {
    const message =
      (payload && typeof payload === "object" && "error" in payload && typeof (payload as { error?: unknown }).error === "string"
        ? (payload as { error: string }).error
        : null) || `Request failed (${res.status})`
    const err = new Error(message) as Error & { status?: number; code?: string }
    err.status = res.status
    if (payload && typeof payload === "object" && "code" in payload && typeof (payload as { code?: unknown }).code === "string") {
      err.code = (payload as { code: string }).code
    }
    throw err
  }
  return payload as T
}

export async function submitNebulaRequest(
  body: {
    clientRequestKey: string
    promptText: string
    spaceId?: string | null
    expectedBaseRevisionId?: string | null
    explicitAction?: Record<string, unknown> | null
    drainJobInline?: boolean
  },
  options?: RequestOptions,
): Promise<NebulaV5SubmitResponse> {
  const res = await authenticatedFetch("/api/v3/nebula/requests", {
    method: "POST",
    headers: buildHeaders(options, { "Idempotency-Key": body.clientRequestKey }),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<NebulaV5SubmitResponse>(res)
}

export async function listNebulaRequests(
  limit = 20,
  options?: RequestOptions,
): Promise<{ requests: NebulaV5Request[] }> {
  const res = await authenticatedFetch(`/api/v3/nebula/requests?limit=${encodeURIComponent(String(limit))}`, {
    method: "GET",
    headers: buildHeaders(options),
    signal: options?.signal,
  })
  return readJson<{ requests: NebulaV5Request[] }>(res)
}

export async function getNebulaRequestSnapshot(
  requestId: string,
  afterSeq = 0,
  options?: RequestOptions,
): Promise<NebulaV5RequestSnapshot> {
  const res = await authenticatedFetch(
    `/api/v3/nebula/requests/${encodeURIComponent(requestId)}?afterSeq=${encodeURIComponent(String(afterSeq))}`,
    {
      method: "GET",
      headers: buildHeaders(options),
      signal: options?.signal,
    },
  )
  return readJson<NebulaV5RequestSnapshot>(res)
}

export async function cancelNebulaRequest(
  requestId: string,
  options?: RequestOptions,
): Promise<{ cancelled: boolean; request: NebulaV5Request }> {
  const res = await authenticatedFetch(`/api/v3/nebula/requests/${encodeURIComponent(requestId)}/cancel`, {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  return readJson<{ cancelled: boolean; request: NebulaV5Request }>(res)
}

export async function approveNebulaConfirmation(
  confirmationId: string,
  body: {
    spaceId?: string | null
    expectedPayload?: unknown
    permissionSnapshotHash?: string | null
  } = {},
  options?: RequestOptions,
): Promise<{ approved: boolean; confirmation: NebulaV5ConfirmationPayload }> {
  const res = await authenticatedFetch(
    `/api/v3/nebula/confirmations/${encodeURIComponent(confirmationId)}/approve`,
    {
      method: "POST",
      headers: buildHeaders(options),
      body: JSON.stringify(body),
      signal: options?.signal,
    },
  )
  return readJson<{ approved: boolean; confirmation: NebulaV5ConfirmationPayload }>(res)
}

export async function rejectNebulaConfirmation(
  confirmationId: string,
  options?: RequestOptions,
): Promise<{ rejected: boolean; confirmation: NebulaV5ConfirmationPayload }> {
  const res = await authenticatedFetch(
    `/api/v3/nebula/confirmations/${encodeURIComponent(confirmationId)}/reject`,
    {
      method: "POST",
      headers: buildHeaders(options),
      body: JSON.stringify({}),
      signal: options?.signal,
    },
  )
  return readJson<{ rejected: boolean; confirmation: NebulaV5ConfirmationPayload }>(res)
}

export async function listNebulaContext(
  options?: RequestOptions,
): Promise<{ items: NebulaV5ContextItem[] }> {
  const res = await authenticatedFetch("/api/v3/nebula/context", {
    method: "GET",
    headers: buildHeaders(options),
    signal: options?.signal,
  })
  return readJson<{ items: NebulaV5ContextItem[] }>(res)
}

export async function saveNebulaContext(
  body: {
    summaryText: string
    sourceSpaceId?: string | null
    ownershipKind?: string
  },
  options?: RequestOptions,
): Promise<{ item: NebulaV5ContextItem }> {
  const res = await authenticatedFetch("/api/v3/nebula/context", {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<{ item: NebulaV5ContextItem }>(res)
}

export async function forgetNebulaContext(
  contextId: string,
  options?: RequestOptions,
): Promise<{ deleted: boolean; contextId: string }> {
  const res = await authenticatedFetch(`/api/v3/nebula/context/${encodeURIComponent(contextId)}`, {
    method: "DELETE",
    headers: buildHeaders(options),
    signal: options?.signal,
  })
  return readJson<{ deleted: boolean; contextId: string }>(res)
}

export async function upsertNebulaGrant(
  body: {
    spaceId: string
    recipientUserId: string
    ownerShareEnabled?: boolean
    recipientAssistantEnabled?: boolean
  },
  options?: RequestOptions,
): Promise<{ grant: NebulaV5Grant }> {
  const res = await authenticatedFetch("/api/v3/nebula/grants", {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<{ grant: NebulaV5Grant }>(res)
}

export async function revokeNebulaGrant(
  body: {
    spaceId: string
    recipientUserId: string
  },
  options?: RequestOptions,
): Promise<{
  revoked: boolean
  invalidatedContextCount?: number
  pausedRoutinesCount?: number
}> {
  const res = await authenticatedFetch("/api/v3/nebula/grants/revoke", {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<{
    revoked: boolean
    invalidatedContextCount?: number
    pausedRoutinesCount?: number
  }>(res)
}

export async function listNebulaRoutines(
  options?: RequestOptions,
): Promise<{ routines: NebulaV5Routine[] }> {
  const res = await authenticatedFetch("/api/v3/nebula/routines", {
    method: "GET",
    headers: buildHeaders(options),
    signal: options?.signal,
  })
  return readJson<{ routines: NebulaV5Routine[] }>(res)
}

export async function createNebulaRoutine(
  body: {
    spaceId?: string | null
    name: string
    purpose: string
    scheduleExpr: string
    timezone?: string
    notificationChannel?: string
  },
  options?: RequestOptions,
): Promise<{ routine: NebulaV5Routine }> {
  const res = await authenticatedFetch("/api/v3/nebula/routines", {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<{ routine: NebulaV5Routine }>(res)
}

export async function setNebulaRoutineEnabled(
  routineId: string,
  body: { enabled: boolean; notificationChannel?: string },
  options?: RequestOptions,
): Promise<{ routine: NebulaV5Routine }> {
  const res = await authenticatedFetch(`/api/v3/nebula/routines/${encodeURIComponent(routineId)}`, {
    method: "PATCH",
    headers: buildHeaders(options),
    body: JSON.stringify(body),
    signal: options?.signal,
  })
  return readJson<{ routine: NebulaV5Routine }>(res)
}

export async function runNebulaRoutineNow(
  routineId: string,
  scheduledForUtc?: string,
  options?: RequestOptions,
): Promise<{ deduplicated: boolean; run: Record<string, unknown> }> {
  const res = await authenticatedFetch(`/api/v3/nebula/routines/${encodeURIComponent(routineId)}/run`, {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify(scheduledForUtc ? { scheduledForUtc } : {}),
    signal: options?.signal,
  })
  return readJson<{ deduplicated: boolean; run: Record<string, unknown> }>(res)
}

export async function closeSpacePreserveData(
  spaceId: string,
  options?: RequestOptions,
): Promise<{ space: { spaceId: string; status: string; dataRetained: boolean } }> {
  const res = await authenticatedFetch(`/api/v3/spaces/${encodeURIComponent(spaceId)}/close`, {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  return readJson<{ space: { spaceId: string; status: string; dataRetained: boolean } }>(res)
}

export async function reopenClosedSpace(
  spaceId: string,
  options?: RequestOptions,
): Promise<{ space: { spaceId: string; status: string; dataRetained: boolean } }> {
  const res = await authenticatedFetch(`/api/v3/spaces/${encodeURIComponent(spaceId)}/reopen`, {
    method: "POST",
    headers: buildHeaders(options),
    body: JSON.stringify({}),
    signal: options?.signal,
  })
  return readJson<{ space: { spaceId: string; status: string; dataRetained: boolean } }>(res)
}

export async function getNebulaConnectorContract(
  options?: RequestOptions,
): Promise<NebulaV5ConnectorContract> {
  const res = await authenticatedFetch("/api/v3/nebula/connectors/contract", {
    method: "GET",
    headers: buildHeaders(options),
    signal: options?.signal,
  })
  return readJson<NebulaV5ConnectorContract>(res)
}
