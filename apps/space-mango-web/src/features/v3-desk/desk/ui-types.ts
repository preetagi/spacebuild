import type { SpaceDocumentV3, SpaceRole } from "@space-mango/spec"
import type {
  NebulaActionDecision,
  NebulaBuildStatus,
  NebulaDecisionInput,
  NebulaMessageBlock,
  NebulaMessageBlockV4,
  NebulaQuestionChoice as BaseNebulaQuestionChoice,
  PollData,
  PollOptionData,
  PollSummaryV4,
} from "../NebulaMessageBlocks"
import type { HomePinInfo, HomePinItem } from "../HomePinsTray"
import type { WidgetCapabilityV4 } from "../widget-bridge"

export type DeskLayoutMode = "sidebar" | "canvas"

export type CanvasPoint = { x: number; y: number }

export type CanvasSpaceSummary = {
  spaceId: string
  name: string
  x: number
  y: number
  openCardIds: string[]
  cardPositions?: Record<string, CanvasPoint>
}

export type CanvasContextPayload = {
  layoutMode: DeskLayoutMode
  pan: CanvasPoint
  zoom: number
  openSpaceIds: string[]
  spaces: CanvasSpaceSummary[]
}

export type CanvasCommand = {
  type:
    | "focus_canvas_space"
    | "focus_canvas_card"
    | "add_space_to_canvas"
    | "set_canvas_viewport"
    | "arrange_canvas"
    | "set_layout_mode"
  spaceId?: string
  cardId?: string
  x?: number
  y?: number
  zoom?: number
  preset?: "fit_all" | "reset" | "zoom_in" | "zoom_out"
  layoutMode?: DeskLayoutMode
  arrangement?: "side_by_side" | "grid" | "reset_positions"
}

export type NebulaQuestionChoice = BaseNebulaQuestionChoice & {
  actionKind?: string
  actionPayload?: Record<string, unknown>
}

export type {
  HomePinInfo,
  HomePinItem,
  NebulaActionDecision,
  NebulaBuildStatus,
  NebulaDecisionInput,
  NebulaMessageBlock,
  NebulaMessageBlockV4,
  PollData,
  PollOptionData,
  PollSummaryV4,
  WidgetCapabilityV4,
}

export type FilterPredicate = {
  op: "eq" | "ne" | "neq" | "gt" | "gte" | "lt" | "lte" | "contains" | "in" | "and" | "or"
  fieldId?: string
  value?: string | number | boolean | Array<string | number | boolean> | null
  children?: FilterPredicate[]
  predicates?: FilterPredicate[]
}

export type SpaceDocRecord = {
  id: string
  spaceId: string
  cardId?: string | null
  title: string
  docJson: Record<string, unknown>
  markdownCache?: string
  recordVersion: number
  updatedBy?: string | null
  updatedAt: string
}

export type SpaceRecord = {
  id: string
  spaceId: string
  entityId: string
  values: Record<string, unknown>
  retainedValues?: Record<string, unknown>
  recordVersion: number
  archived?: boolean
  createdBy?: string | null
  createdByName?: string | null
  updatedBy?: string | null
  updatedByName?: string | null
  updatedAt: string
}

export type QueryResult = {
  queryId: string
  value: number
  count?: number
  computedAt?: string
}

export type ReactionSummary = {
  cardId: string
  recordId?: string | null
  counts: Record<string, number>
  viewerEmojis: string[]
  totalCheers: number
  recentCelebration?: string | null
}

export type ShareLinkInfo = {
  id: string
  spaceId: string
  cardId?: string | null
  token?: string
  urlPath: string
  access: "view" | "use" | "shape"
  remixable: boolean
  requiresAuth: boolean
  expiresAt?: string | null
  revokedAt?: string | null
  useCount?: number
  createdAt?: string
}

export type SpaceRevisionInfo = {
  id: string
  spaceId: string
  revisionNumber: number
  status: "draft" | "published" | "archived"
  summary?: string
  createdByName?: string | null
  publishedAt?: string | null
  createdAt: string
}

export type PendingTask = {
  id: string
  spaceId: string
  spaceName?: string
  kind: "approval" | "ai_button" | "sandbox_job" | "mcp_write"
  status: "pending" | "awaiting_approval" | "running" | "completed" | "rejected" | "failed" | "cancelled"
  ruleId?: string | null
  title: string
  summary: string
  requestedByName?: string | null
  payload?: Record<string, unknown>
  createdAt: string
}

export type BackgroundJobInfo = {
  id: string
  spaceId?: string | null
  spaceName?: string | null
  kind?: string
  title: string
  status: "pending" | "running" | "completed" | "failed" | "cancelled"
  progressStage?: string
  agentIcon?: string
  threadId?: string | null
  messageId?: string | null
  createdAt: string
  updatedAt: string
}

export type MemoryPrinciple = {
  id: string
  userId: string
  subject: string
  relation: string
  object: string
  confidence?: number
  validFrom?: string
  validTo?: string | null
  createdAt: string
}

export type InboxNotification = {
  id: string
  spaceId: string
  spaceName: string
  kind: "approval" | "activity" | "remix" | "system"
  title: string
  body: string
  taskId?: string | null
  read: boolean
  createdAt: string
}

export type SpaceMemberInfo = {
  userId: string
  name: string
  email?: string
  role: SpaceRole
  avatarInitials?: string
  joinedAt?: string
}

export type DeskState = {
  openCardIds: string[]
  minimizedCardIds?: string[]
  activeViewMap: Record<string, string>
  focusedCardId?: string | null
}

export type SpaceSummary = {
  id: string
  spaceId?: string
  name: string
  icon?: string
  theme?: string
  role: SpaceRole
  hasDraft?: boolean
  updatedAt?: string
  cardCount?: number
  pendingApprovals?: number
}

export type SpaceDetailResponse = {
  id?: string
  spaceId?: string
  space: SpaceSummary
  document: SpaceDocumentV3
  draftDocument?: SpaceDocumentV3 | null
  hasDraft: boolean
  recordsByEntity: Record<string, SpaceRecord[]>
  docsById?: Record<string, SpaceDocRecord>
  queries: Record<string, QueryResult>
  reactionsByCard: Record<string, ReactionSummary>
  revisions: SpaceRevisionInfo[]
  shareLinks: ShareLinkInfo[]
  members: SpaceMemberInfo[]
  tasks: PendingTask[]
  desk: DeskState
}

export type ConnectorInfo = {
  id: string
  name: string
  category: string
  description: string
  state: "adapter_required" | "setup_required" | "ready" | "connected"
  statusMessage: string
  configured: boolean
  connected: boolean
  capabilities: string[]
}

export type NebulaThread = {
  id: string
  scope: "personal" | "space_session"
  spaceId?: string | null
  title: string
  updatedAt: string
}

export type NebulaMessageStatus =
  | "streaming"
  | "complete"
  | "error"
  | "in_progress"
  | "completed"
  | "cancelled"
  | "failed"

export type NebulaMessage = {
  id: string
  threadId: string
  sequence: number
  role: "user" | "assistant" | "system" | "tool"
  authorUserId?: string | null
  activeSpaceId?: string | null
  openCardIds?: string[]
  content: string
  createdAt: string
  turnId?: string | null
  revision?: number
  clientId?: string | null
  status?: NebulaMessageStatus
  blocks?: NebulaMessageBlock[]
  blocksJson?: NebulaMessageBlock[]
  parentMessageId?: string | null
  reactions?: Record<string, number>
  replyCount?: number
}

export type NebulaStreamFrameV4 =
  | {
      type: "turn_state"
      turnId: string
      threadId: string
      status: "in_progress" | "completed" | "cancelled" | "failed"
      streamGeneration: number
      seq: number
    }
  | {
      type: "message_started"
      messageId: string
      turnId: string
      seq: number
    }
  | {
      type: "message_delta"
      messageId: string
      blockId: string
      textDelta: string
      seq: number
    }
  | {
      type: "message_block"
      messageId: string
      block: NebulaMessageBlock
      seq: number
    }
  | {
      type: "message_finished"
      messageId: string
      status: "completed" | "cancelled" | "failed"
      blocks: NebulaMessageBlock[]
      seq: number
    }
  | {
      type: "resync_required"
      threadId: string
      reason: string
      seq?: number
    }
