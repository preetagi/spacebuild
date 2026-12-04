import { authenticatedFetch, publicOrAuthenticatedFetch } from "@/auth/client"
import type { WidgetActionExecuteResultV4 } from "./CustomWidgetFrame"
import type {
  CardAccess as CardAccessLevel,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceFieldDefinition as EntityFieldSpec,
  SpaceRole,
} from "@space-mango/spec"
import type {
  BackgroundJobInfo,
  CanvasCommand,
  CanvasContextPayload,
  ConnectorInfo,
  DeskLayoutMode,
  DeskState,
  HomePinItem,
  InboxNotification,
  MemoryPrinciple,
  NebulaMessage,
  NebulaMessageBlock,
  NebulaStreamFrameV4,
  NebulaThread,
  PendingTask,
  PollData,
  QueryResult,
  ReactionSummary,
  ShareLinkInfo,
  SpaceDetailResponse,
  SpaceDocRecord,
  SpaceMemberInfo,
  SpaceRecord,
  SpaceSummary,
} from "./desk/ui-types"

const API_BASE = "/api/v3"

export type RequestOptions = {
  actorId?: string
  signal?: AbortSignal
}

export class V3ApiError extends Error {
  status: number
  code?: string
  payload: Record<string, unknown>

  constructor(message: string, status: number, payload: Record<string, unknown> = {}) {
    super(message)
    this.name = "V3ApiError"
    this.status = status
    this.code =
      typeof payload.code === "string"
        ? payload.code
        : typeof payload.error === "string"
          ? payload.error
          : undefined
    this.payload = payload
  }
}

function sanitizeErrorMessage(rawMessage: string, status: number, rawCode = ""): string {
  const combined = `${rawCode} ${rawMessage}`
  if (/INVALID_MESSAGE_CONTENT/i.test(combined)) {
    return "Space Mango couldn't understand that message. Please try asking again."
  }
  if (/PARSE_ERROR|SYNTAX_ERROR/i.test(combined)) {
    return "Something unexpected happened. Please try again."
  }
  if (/\b(sql|rls|postgres|pg_|constraint|stack)\b/i.test(rawMessage)) {
    return "Space Mango couldn't save that change right now. Please try again."
  }
  if (status === 401) {
    return rawMessage || "Please sign in again to continue."
  }
  if (status === 403) {
    return rawMessage && !/^FORBIDDEN$/i.test(rawMessage)
      ? rawMessage
      : "You do not have permission to make that change."
  }
  if (status === 404) {
    return rawMessage && !/_NOT_FOUND$/i.test(rawMessage)
      ? rawMessage
      : "The requested Space or item was not found."
  }
  if (status === 408) {
    return rawMessage || "That took longer than expected. Please try again."
  }
  if (status === 409) {
    return rawMessage || "Someone else just updated this item. Refresh to see the latest."
  }
  if (status === 429) {
    return rawMessage || "Space Mango is taking a short breather. Please try again in a moment."
  }
  if (status >= 500) {
    return "Space Mango service had a hiccup. Please try again in a moment."
  }
  return rawMessage || "Space Mango could not complete that request."
}

function extractApiError(payload: Record<string, unknown>, status: number, fallback: string): string {
  const rawCode =
    typeof payload.code === "string"
      ? payload.code
      : typeof payload.error === "string"
        ? payload.error
        : ""
  const hasExplicit = (typeof payload.message === "string" && payload.message.trim().length > 0) || Boolean(rawCode)
  const rawMessage =
    typeof payload.message === "string" && payload.message.trim().length > 0
      ? payload.message.trim()
      : rawCode || (status === 401 || status === 403 || status === 408 || status === 429 ? "" : fallback)
  return sanitizeErrorMessage(rawMessage, status, rawCode) || (hasExplicit ? rawMessage : fallback)
}

function buildHeaders(options: RequestOptions = {}, hasBody = false): Headers {
  const headers = new Headers()
  if (hasBody) headers.set("content-type", "application/json")
  if (options.actorId) headers.set("x-space-mango-actor", options.actorId)
  return headers
}

async function requestV3<T>(
  path: string,
  init: { method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"; body?: unknown } = {},
  options: RequestOptions = {},
): Promise<T> {
  const hasBody = init.body !== undefined
  const response = await authenticatedFetch(`${API_BASE}${path}`, {
    method: init.method ?? "GET",
    headers: buildHeaders(options, hasBody),
    body: hasBody ? JSON.stringify(init.body) : undefined,
    signal: options.signal,
    credentials: "same-origin",
  })

  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    const message = extractApiError(
      payload,
      response.status,
      "Space Mango could not complete that request.",
    )
    throw new V3ApiError(message, response.status, payload)
  }
  return payload as T
}

function normalizeNebulaMessage(msg: NebulaMessage): NebulaMessage {
  const blocks = Array.isArray(msg.blocks)
    ? msg.blocks
    : Array.isArray(msg.blocksJson)
      ? msg.blocksJson
      : undefined
  return {
    ...msg,
    ...(blocks ? { blocks } : {}),
  }
}

export async function listSpaces(options: RequestOptions = {}): Promise<SpaceSummary[]> {
  const result = await requestV3<{ spaces?: SpaceSummary[] }>("/spaces", {}, options)
  return result.spaces ?? []
}

export async function createSpace(
  input: { name?: string; prompt?: string; icon?: string; theme?: string },
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>("/spaces", { method: "POST", body: input }, options)
}

export async function getSpace(
  spaceId: string,
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(`/spaces/${encodeURIComponent(spaceId)}`, {}, options)
}

export async function updateDeskState(
  spaceId: string,
  desk: Partial<DeskState>,
  options: RequestOptions = {},
): Promise<{ desk: DeskState }> {
  return requestV3<{ desk: DeskState }>(
    `/spaces/${encodeURIComponent(spaceId)}/desk`,
    { method: "PATCH", body: desk },
    options,
  )
}

export async function createManualCard(
  spaceId: string,
  input: {
    kind: "doc" | "tracker" | "checklist"
    title: string
    icon?: string
    fields?: Record<string, EntityFieldSpec>
  },
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/spaces/${encodeURIComponent(spaceId)}/cards`,
    { method: "POST", body: input },
    options,
  )
}

export async function updateCardPermissions(
  spaceId: string,
  cardId: string,
  permissions: Partial<Record<SpaceRole, CardAccessLevel>>,
  options: RequestOptions = {},
): Promise<{ cardId: string; permissions: Record<SpaceRole, CardAccessLevel> }> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/cards/${encodeURIComponent(cardId)}/permissions`,
    { method: "PATCH", body: { permissions } },
    options,
  )
}

export async function getDoc(
  spaceId: string,
  docId: string,
  options: RequestOptions = {},
): Promise<{ doc: SpaceDocRecord }> {
  return requestV3<{ doc: SpaceDocRecord }>(
    `/spaces/${encodeURIComponent(spaceId)}/docs/${encodeURIComponent(docId)}`,
    {},
    options,
  )
}

export async function saveDoc(
  spaceId: string,
  docId: string,
  payload: { docJson: Record<string, unknown>; markdownCache?: string; expectedVersion?: number },
  options: RequestOptions = {},
): Promise<{ doc: SpaceDocRecord }> {
  return requestV3<{ doc: SpaceDocRecord }>(
    `/spaces/${encodeURIComponent(spaceId)}/docs/${encodeURIComponent(docId)}`,
    { method: "PATCH", body: payload },
    options,
  )
}

export async function saveDraft(
  spaceId: string,
  document: SpaceDocumentV3,
  options: RequestOptions = {},
): Promise<{ hasDraft: boolean; draftDocument: SpaceDocumentV3 }> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/draft`,
    { method: "POST", body: { document } },
    options,
  )
}

export async function publishSpace(
  spaceId: string,
  summary?: string,
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/spaces/${encodeURIComponent(spaceId)}/publish`,
    { method: "POST", body: { summary } },
    options,
  )
}

export async function discardDraft(
  spaceId: string,
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/spaces/${encodeURIComponent(spaceId)}/draft`,
    { method: "DELETE" },
    options,
  )
}

export async function rollbackSpace(
  spaceId: string,
  revisionId: string,
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/spaces/${encodeURIComponent(spaceId)}/rollback`,
    { method: "POST", body: { revisionId } },
    options,
  )
}

export type RecordMutationResult = {
  status: "saved" | "committed" | "awaiting_approval" | "archived"
  record?: SpaceRecord
  task?: PendingTask
  queries?: Record<string, QueryResult>
  message?: string
}

export async function createRecord(
  spaceId: string,
  entityId: string,
  values: Record<string, unknown>,
  options: RequestOptions = {},
): Promise<RecordMutationResult> {
  return requestV3<RecordMutationResult>(
    `/spaces/${encodeURIComponent(spaceId)}/entities/${encodeURIComponent(entityId)}/records`,
    { method: "POST", body: { values } },
    options,
  )
}

export async function updateRecord(
  spaceId: string,
  entityId: string,
  recordId: string,
  values: Record<string, unknown>,
  options: RequestOptions & { expectedVersion?: number | null } = {},
): Promise<RecordMutationResult> {
  const { expectedVersion, ...requestOptions } = options
  const body: Record<string, unknown> = { values }
  if (typeof expectedVersion === "number" && Number.isFinite(expectedVersion)) {
    body.expectedVersion = expectedVersion
  }
  return requestV3<RecordMutationResult>(
    `/spaces/${encodeURIComponent(spaceId)}/entities/${encodeURIComponent(entityId)}/records/${encodeURIComponent(recordId)}`,
    { method: "PATCH", body },
    requestOptions,
  )
}

export async function deleteRecord(
  spaceId: string,
  entityId: string,
  recordId: string,
  options: RequestOptions = {},
): Promise<{ deletedId: string; queries?: Record<string, QueryResult> }> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/entities/${encodeURIComponent(entityId)}/records/${encodeURIComponent(recordId)}`,
    { method: "DELETE" },
    options,
  )
}

export async function runQuery(
  spaceId: string,
  queryId: string,
  options: RequestOptions = {},
): Promise<QueryResult> {
  return requestV3<QueryResult>(
    `/spaces/${encodeURIComponent(spaceId)}/queries/${encodeURIComponent(queryId)}/run`,
    { method: "POST", body: {} },
    options,
  )
}

export async function downloadEntityCsv(
  spaceId: string,
  entityId: string,
  filenameHint: string,
  options: RequestOptions = {},
): Promise<void> {
  const response = await authenticatedFetch(
    `${API_BASE}/spaces/${encodeURIComponent(spaceId)}/entities/${encodeURIComponent(entityId)}/export.csv`,
    {
      method: "GET",
      headers: buildHeaders(options, false),
      signal: options.signal,
      credentials: "same-origin",
    },
  )
  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
    throw new V3ApiError(
      extractApiError(payload, response.status, "Could not export CSV right now."),
      response.status,
      payload,
    )
  }
  const blob = await response.blob()
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement("a")
  anchor.href = objectUrl
  anchor.download = `${filenameHint.replace(/[^a-zA-Z0-9_-]+/g, "-").toLowerCase() || "records"}.csv`
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  URL.revokeObjectURL(objectUrl)
}

export async function runAiTask(
  spaceId: string,
  taskId: string,
  input: Record<string, unknown>,
  options: RequestOptions = {},
): Promise<{ result: Record<string, unknown>; message?: string }> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/ai-tasks/${encodeURIComponent(taskId)}/run`,
    { method: "POST", body: { input } },
    options,
  )
}

export async function toggleReaction(
  spaceId: string,
  payload: { cardId: string; recordId?: string; emoji: string; cheer?: boolean },
  options: RequestOptions = {},
): Promise<{ summary: ReactionSummary }> {
  return requestV3<{ summary: ReactionSummary }>(
    `/spaces/${encodeURIComponent(spaceId)}/reactions`,
    { method: "POST", body: payload },
    options,
  )
}

export async function createShareLink(
  spaceId: string,
  payload: {
    cardId?: string | null
    access: "view" | "use" | "shape"
    remixable: boolean
    requiresAuth?: boolean
  },
  options: RequestOptions = {},
): Promise<{ shareLink: ShareLinkInfo }> {
  return requestV3<{ shareLink: ShareLinkInfo }>(
    `/spaces/${encodeURIComponent(spaceId)}/share-links`,
    { method: "POST", body: payload },
    options,
  )
}

export async function revokeShareLink(
  spaceId: string,
  linkId: string,
  options: RequestOptions = {},
): Promise<{ revokedId: string }> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/share-links/${encodeURIComponent(linkId)}`,
    { method: "DELETE" },
    options,
  )
}

export async function resolveShareLink(
  token: string,
  options: RequestOptions = {},
): Promise<{ space: SpaceDetailResponse; shareLink: ShareLinkInfo }> {
  const response = await publicOrAuthenticatedFetch(
    `/api/v3/share/${encodeURIComponent(token)}/resolve`,
    {
      method: "POST",
      headers: buildHeaders(options, true),
      body: JSON.stringify({}),
      signal: options.signal,
      credentials: "same-origin",
    },
  )
  const payload = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    throw new V3ApiError(
      extractApiError(payload, response.status, "Share link is unavailable."),
      response.status,
      payload,
    )
  }
  return payload as { space: SpaceDetailResponse; shareLink: ShareLinkInfo }
}

export async function joinShareLink(
  token: string,
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/share/${encodeURIComponent(token)}/join`,
    { method: "POST", body: {} },
    options,
  )
}

export async function listMembers(
  spaceId: string,
  options: RequestOptions = {},
): Promise<SpaceMemberInfo[]> {
  const res = await requestV3<{ members?: SpaceMemberInfo[] }>(
    `/spaces/${encodeURIComponent(spaceId)}/members`,
    {},
    options,
  )
  return res.members ?? []
}

export async function inviteMember(
  spaceId: string,
  payload: { email: string; role: "editor" | "member" | "viewer" },
  options: RequestOptions = {},
): Promise<SpaceMemberInfo[]> {
  const res = await requestV3<{ members?: SpaceMemberInfo[] }>(
    `/spaces/${encodeURIComponent(spaceId)}/members`,
    { method: "POST", body: payload },
    options,
  )
  return res.members ?? []
}

export async function updateMemberRole(
  spaceId: string,
  userId: string,
  role: "editor" | "member" | "viewer",
  options: RequestOptions = {},
): Promise<SpaceMemberInfo[]> {
  const res = await requestV3<{ members?: SpaceMemberInfo[] }>(
    `/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`,
    { method: "PATCH", body: { role } },
    options,
  )
  return res.members ?? []
}

export async function removeMember(
  spaceId: string,
  userId: string,
  options: RequestOptions = {},
): Promise<SpaceMemberInfo[]> {
  const res = await requestV3<{ members?: SpaceMemberInfo[] }>(
    `/spaces/${encodeURIComponent(spaceId)}/members/${encodeURIComponent(userId)}`,
    { method: "DELETE" },
    options,
  )
  return res.members ?? []
}

export async function listConnectors(
  options: RequestOptions = {},
): Promise<ConnectorInfo[]> {
  const res = await requestV3<{ connectors?: ConnectorInfo[] }>("/connectors", {}, options)
  return res.connectors ?? []
}

export async function remixShareLink(
  token: string,
  payload: { name?: string } = {},
  options: RequestOptions = {},
): Promise<SpaceDetailResponse> {
  return requestV3<SpaceDetailResponse>(
    `/share/${encodeURIComponent(token)}/remix`,
    { method: "POST", body: payload },
    options,
  )
}

export async function getInboxNotifications(
  options: RequestOptions = {},
): Promise<{ notifications: InboxNotification[]; pendingApprovalsCount: number }> {
  return requestV3("/inbox/notifications", {}, options)
}

export async function getActiveJobs(
  options: RequestOptions = {},
): Promise<{ jobs: BackgroundJobInfo[] }> {
  return requestV3<{ jobs: BackgroundJobInfo[] }>("/jobs/active", {}, options)
}

export async function cancelTask(
  taskId: string,
  note?: string,
  options: RequestOptions = {},
): Promise<{ task: PendingTask }> {
  return requestV3<{ task: PendingTask }>(
    `/tasks/${encodeURIComponent(taskId)}/cancel`,
    { method: "POST", body: { note } },
    options,
  )
}

export async function approveTask(
  taskId: string,
  note?: string,
  options: RequestOptions = {},
): Promise<{ task: PendingTask; record?: SpaceRecord }> {
  return requestV3(
    `/tasks/${encodeURIComponent(taskId)}/approve`,
    { method: "POST", body: { note } },
    options,
  )
}

export async function rejectTask(
  taskId: string,
  note?: string,
  options: RequestOptions = {},
): Promise<{ task: PendingTask }> {
  return requestV3(
    `/tasks/${encodeURIComponent(taskId)}/reject`,
    { method: "POST", body: { note } },
    options,
  )
}

export async function listMemoryPrinciples(
  options: RequestOptions = {},
): Promise<{ principles: MemoryPrinciple[]; edges?: unknown[] }> {
  return requestV3<{ principles: MemoryPrinciple[]; edges?: unknown[] }>(
    "/memory/principles",
    {},
    options,
  )
}

export async function forgetMemoryPrinciple(
  id: string,
  options: RequestOptions = {},
): Promise<{ deletedId: string }> {
  return requestV3<{ deletedId: string }>(
    `/memory/principles/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    options,
  )
}

export async function listNebulaThreads(options: RequestOptions = {}): Promise<NebulaThread[]> {
  const result = await requestV3<{ threads?: NebulaThread[] }>("/nebula/threads", {}, options)
  return result.threads ?? []
}

export async function createNebulaThread(
  payload: { scope?: "personal" | "space_session"; spaceId?: string | null; title?: string } = {},
  options: RequestOptions = {},
): Promise<{ thread: NebulaThread }> {
  return requestV3<{ thread: NebulaThread }>(
    "/nebula/threads",
    { method: "POST", body: payload },
    options,
  )
}

export async function getNebulaMessages(
  threadId: string,
  options: RequestOptions = {},
): Promise<NebulaMessage[]> {
  const result = await requestV3<{ messages?: NebulaMessage[] }>(
    `/nebula/threads/${encodeURIComponent(threadId)}/messages`,
    {},
    options,
  )
  return (result.messages ?? []).map(normalizeNebulaMessage)
}

export type NebulaTurnPayload = {
  threadId: string
  message: string
  parentMessageId?: string | null
  activeSpaceId?: string | null
  openCardIds?: string[]
  activeCardId?: string | null
  activeViewId?: string | null
  layoutMode?: DeskLayoutMode
  canvasContext?: CanvasContextPayload | null
  clientId?: string
  turnId?: string
  streamVersion?: "v4"
}

export type NebulaTurnResult = {
  reply: string
  messageId?: string
  threadId?: string
  turnId?: string
  status?: string
  blocks?: NebulaMessageBlock[]
  assistantMessage?: NebulaMessage
  message?: NebulaMessage | null
  deduplicated?: boolean
  poll?: PollData | null
  dispatchedJobs?: BackgroundJobInfo[]
  updatedSpace?: SpaceDetailResponse
  createdSpace?: SpaceDetailResponse
  draftDocument?: SpaceDocumentV3
  hasDraft?: boolean
  canvasCommands?: CanvasCommand[]
}

export type NebulaTurnCallbacks = {
  onDelta?: (delta: string) => void
  onStatus?: (status: string) => void
  onDocumentDraft?: (doc: SpaceDocumentV3) => void
  onBlock?: (block: NebulaMessageBlock, messageId?: string) => void
  onEvent?: (frame: NebulaStreamFrameV4) => void
}

/**
 * Streams a Nebula Chat turn over SSE, supporting both V3 (`status`, `delta`, `done`)
 * and V4 (`turn_state`, `message_started`, `message_delta`, `message_block`,
 * `message_finished`, `resync_required`) frames without duplicate text deltas.
 */
export async function sendNebulaTurn(
  payload: NebulaTurnPayload,
  callbacks: NebulaTurnCallbacks = {},
  options: RequestOptions = {},
): Promise<NebulaTurnResult> {
  const headers = buildHeaders(options, true)
  headers.set("accept", "text/event-stream, application/json")

  const response = await authenticatedFetch(`${API_BASE}/nebula/turn`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    signal: options.signal,
    credentials: "same-origin",
  })

  if (!response.ok) {
    const errBody = (await response.json().catch(() => ({}))) as Record<string, unknown>
    throw new V3ApiError(
      extractApiError(errBody, response.status, "Nebula could not reply right now."),
      response.status,
      errBody,
    )
  }

  const contentType = response.headers.get("content-type") ?? ""
  if (!contentType.includes("text/event-stream") || !response.body) {
    const json = (await response.json()) as NebulaTurnResult
    if (json.reply) callbacks.onDelta?.(json.reply)
    if (Array.isArray(json.blocks)) {
      for (const blk of json.blocks) {
        callbacks.onBlock?.(blk, json.messageId)
      }
    }
    if (json.draftDocument) callbacks.onDocumentDraft?.(json.draftDocument)
    return json
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ""
  let accumulated = ""
  let sawLegacyDelta = false
  let finalResult: NebulaTurnResult = { reply: "" }

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })

    const chunks = buffer.split("\n\n")
    buffer = chunks.pop() ?? ""

    for (const chunk of chunks) {
      const lines = chunk.split("\n")
      let eventType = "message"
      const dataLines: string[] = []
      for (const line of lines) {
        if (line.startsWith("event:")) eventType = line.slice(6).trim()
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim())
      }
      const rawData = dataLines.join("\n")
      if (!rawData || rawData === "[DONE]") continue

      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(rawData) as Record<string, unknown>
      } catch {
        sawLegacyDelta = true
        accumulated += rawData
        callbacks.onDelta?.(rawData)
        continue
      }

      const kind = typeof parsed.type === "string" ? parsed.type : eventType

      if (kind === "status" && typeof parsed.status === "string") {
        callbacks.onStatus?.(parsed.status)
      } else if (kind === "delta") {
        const deltaText =
          typeof parsed.delta === "string"
            ? parsed.delta
            : typeof parsed.text === "string"
              ? parsed.text
              : ""
        if (deltaText) {
          sawLegacyDelta = true
          accumulated += deltaText
          callbacks.onDelta?.(deltaText)
        }
      } else if (kind === "turn_state") {
        const frame = parsed as Extract<NebulaStreamFrameV4, { type: "turn_state" }>
        if (frame.turnId) finalResult.turnId = frame.turnId
        if (frame.threadId) finalResult.threadId = frame.threadId
        if (frame.status) finalResult.status = frame.status
        callbacks.onEvent?.(frame)
      } else if (kind === "message_started") {
        const frame = parsed as Extract<NebulaStreamFrameV4, { type: "message_started" }>
        if (frame.messageId) finalResult.messageId = frame.messageId
        if (frame.turnId) finalResult.turnId = frame.turnId
        callbacks.onEvent?.(frame)
      } else if (kind === "message_delta") {
        const frame = parsed as Extract<NebulaStreamFrameV4, { type: "message_delta" }>
        callbacks.onEvent?.(frame)
        // Avoid double-appending when backend emits paired V3 `delta` + V4 `message_delta`
        if (!sawLegacyDelta && typeof frame.textDelta === "string" && frame.textDelta) {
          accumulated += frame.textDelta
          callbacks.onDelta?.(frame.textDelta)
        }
      } else if (kind === "message_block") {
        const frame = parsed as Extract<NebulaStreamFrameV4, { type: "message_block" }>
        if (frame.block) {
          const existing = Array.isArray(finalResult.blocks) ? finalResult.blocks : []
          const idx = existing.findIndex((b) => b.id === frame.block.id)
          finalResult.blocks =
            idx >= 0
              ? existing.map((b, i) => (i === idx ? frame.block : b))
              : [...existing, frame.block]
          callbacks.onBlock?.(frame.block, frame.messageId)
        }
        callbacks.onEvent?.(frame)
      } else if (kind === "message_finished") {
        const frame = parsed as Extract<NebulaStreamFrameV4, { type: "message_finished" }>
        if (frame.messageId) finalResult.messageId = frame.messageId
        if (frame.status) finalResult.status = frame.status
        if (Array.isArray(frame.blocks)) {
          finalResult.blocks = frame.blocks
        }
        callbacks.onEvent?.(frame)
      } else if (kind === "resync_required") {
        callbacks.onEvent?.(parsed as Extract<NebulaStreamFrameV4, { type: "resync_required" }>)
      } else if (kind === "draft" && parsed.draftDocument) {
        const doc = parsed.draftDocument as SpaceDocumentV3
        finalResult.draftDocument = doc
        finalResult.hasDraft = true
        callbacks.onDocumentDraft?.(doc)
      } else if (kind === "done" || kind === "complete") {
        const payloadObj = (
          parsed.result && typeof parsed.result === "object"
            ? parsed.result
            : parsed
        ) as Partial<NebulaTurnResult>
        finalResult = {
          ...finalResult,
          ...payloadObj,
          reply:
            typeof payloadObj.reply === "string" && payloadObj.reply.length > 0
              ? payloadObj.reply
              : accumulated,
        }
        if (payloadObj.draftDocument) {
          callbacks.onDocumentDraft?.(payloadObj.draftDocument)
        }
      } else if (kind === "error") {
        const rawCode = typeof parsed.error === "string" ? parsed.error : ""
        const rawError =
          typeof parsed.message === "string"
            ? parsed.message
            : rawCode || "Nebula ran into a problem."
        throw new V3ApiError(
          sanitizeErrorMessage(rawError, 500, rawCode),
          500,
          parsed,
        )
      } else if (typeof parsed.delta === "string") {
        sawLegacyDelta = true
        accumulated += parsed.delta
        callbacks.onDelta?.(parsed.delta)
      } else if (typeof parsed.reply === "string") {
        finalResult = {
          ...finalResult,
          ...(parsed as Partial<NebulaTurnResult>),
          reply: parsed.reply,
        }
      }
    }
  }

  if (!finalResult.reply) finalResult.reply = accumulated
  return finalResult
}

export type NebulaDecisionPayload = {
  threadId: string
  messageId: string
  toolUseId: string
  confirmationToken?: string
  outcome: "confirmed" | "cancelled"
  choiceId?: string
}

export type NebulaDecisionResponse = {
  ok: boolean
  idempotent?: boolean
  message: NebulaMessage
  executedResult?: Record<string, unknown> | null
  dispatchedJobs?: BackgroundJobInfo[]
  emittedBlocks?: NebulaMessageBlock[]
  updatedSpace?: SpaceDetailResponse | null
  poll?: PollData | null
  canvasCommands?: CanvasCommand[]
}

/**
 * Atomically confirms or cancels an interactive Chat action or choice card.
 */
export async function decideNebulaAction(
  payload: NebulaDecisionPayload,
  options: RequestOptions = {},
): Promise<NebulaDecisionResponse> {
  const res = await requestV3<NebulaDecisionResponse>(
    "/nebula/decisions",
    { method: "POST", body: payload },
    options,
  )
  return {
    ...res,
    message: normalizeNebulaMessage(res.message),
  }
}

/**
 * Stops an active Nebula response turn and any builds started inside it.
 */
export async function stopNebulaTurn(
  turnId: string,
  payload: { threadId?: string | null } = {},
  options: RequestOptions = {},
): Promise<{ turnId: string; threadId?: string | null; status: "cancelled" }> {
  return requestV3(
    `/nebula/turns/${encodeURIComponent(turnId)}/stop`,
    { method: "POST", body: payload },
    options,
  )
}

/**
 * Moves a Card (and its bound data, notes, and summaries) into another Space.
 */
export async function moveSpaceCard(
  spaceId: string,
  cardId: string,
  payload: { targetSpaceId: string; targetIndex?: number },
  options: RequestOptions = {},
): Promise<{
  movedCardId: string
  card?: CardSpec
  sourceSpace: SpaceDetailResponse
  targetSpace: SpaceDetailResponse
}> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/cards/${encodeURIComponent(cardId)}/move`,
    { method: "POST", body: payload },
    options,
  )
}

/**
 * Copies a Card into another Space, optionally cloning existing entries.
 */
export async function copySpaceCard(
  spaceId: string,
  cardId: string,
  payload: { targetSpaceId: string; includeData?: boolean },
  options: RequestOptions = {},
): Promise<{
  copiedCard: CardSpec
  card?: CardSpec
  targetSpace: SpaceDetailResponse
}> {
  return requestV3(
    `/spaces/${encodeURIComponent(spaceId)}/cards/${encodeURIComponent(cardId)}/copy`,
    { method: "POST", body: payload },
    options,
  )
}

export async function listHomePins(options: RequestOptions = {}): Promise<HomePinItem[]> {
  const res = await requestV3<{ pins?: HomePinItem[] }>("/home/pins", {}, options)
  return res.pins ?? []
}

export async function pinHomeCard(
  payload: { spaceId: string; cardId: string },
  options: RequestOptions = {},
): Promise<{ pin: HomePinItem; pins: HomePinItem[] }> {
  return requestV3<{ pin: HomePinItem; pins: HomePinItem[] }>(
    "/home/pins",
    { method: "POST", body: payload },
    options,
  )
}

export async function unpinHomeCard(
  pinId: string,
  options: RequestOptions = {},
): Promise<{ deletedId: string; pins?: HomePinItem[] }> {
  return requestV3<{ deletedId: string; pins?: HomePinItem[] }>(
    `/home/pins/${encodeURIComponent(pinId)}`,
    { method: "DELETE" },
    options,
  )
}

export async function reorderHomePins(
  orderedPinIds: string[],
  options: RequestOptions = {},
): Promise<HomePinItem[]> {
  const res = await requestV3<{ pins?: HomePinItem[] }>(
    "/home/pins/order",
    { method: "PATCH", body: { orderedPinIds } },
    options,
  )
  return res.pins ?? []
}

export async function listSpacePolls(
  spaceId: string,
  cardId?: string | null,
  options: RequestOptions = {},
): Promise<PollData[]> {
  const qs = cardId ? `?cardId=${encodeURIComponent(cardId)}` : ""
  const res = await requestV3<{ polls?: PollData[] }>(
    `/spaces/${encodeURIComponent(spaceId)}/polls${qs}`,
    {},
    options,
  )
  return res.polls ?? []
}

export async function createSpacePoll(
  spaceId: string,
  payload: {
    cardId?: string | null
    threadId?: string | null
    question: string
    options: string[]
    allowMultiple?: boolean
    anonymous?: boolean
  },
  options: RequestOptions = {},
): Promise<PollData> {
  const res = await requestV3<{ poll: PollData }>(
    `/spaces/${encodeURIComponent(spaceId)}/polls`,
    { method: "POST", body: payload },
    options,
  )
  return res.poll
}

export async function voteSpacePoll(
  spaceId: string,
  pollId: string,
  optionIds: string[],
  options: RequestOptions = {},
): Promise<PollData> {
  const res = await requestV3<{ poll: PollData }>(
    `/spaces/${encodeURIComponent(spaceId)}/polls/${encodeURIComponent(pollId)}/vote`,
    { method: "POST", body: { optionIds } },
    options,
  )
  return res.poll
}

export async function closeSpacePoll(
  spaceId: string,
  pollId: string,
  options: RequestOptions = {},
): Promise<PollData> {
  const res = await requestV3<{ poll: PollData }>(
    `/spaces/${encodeURIComponent(spaceId)}/polls/${encodeURIComponent(pollId)}/close`,
    { method: "POST", body: {} },
    options,
  )
  return res.poll
}

export async function executeCardWidgetAction(
  spaceId: string,
  cardId: string,
  payload: {
    requestId?: string
    actionKind: string
    title?: string
    summary?: string
    widgetId?: string
    payload: Record<string, unknown>
  },
  options: RequestOptions = {},
): Promise<WidgetActionExecuteResultV4> {
  return requestV3<WidgetActionExecuteResultV4>(
    `/spaces/${encodeURIComponent(spaceId)}/cards/${encodeURIComponent(cardId)}/widget-action`,
    { method: "POST", body: payload },
    options,
  )
}
