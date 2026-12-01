import type { AppThemePreset, FlowDocument, FlowRuntime } from "zero-dom-virtual-layout"

export type AppOwnerKind = "session" | "applet"

export type EntityField = {
  name: string
  label: string
  type: "string" | "number" | "boolean" | "date"
  required: boolean
  options: string[] | null
  minimum?: number
  maximum?: number
  step?: number
}

export type EntityDefinition = {
  name: string
  label: string
  fields: EntityField[]
}

export type ActionBinding = {
  event: string
  operation: string
  entity?: string | null
  idField?: string | null
  filterFields?: string[] | null
  query?: Record<string, unknown> | null
  resultKey?: string | null
}

export type StoredAppState = {
  name: string
  summary: string
  document: FlowDocument
  bindingsByRevision: Record<string, ActionBinding[]>
  entitiesByRevision: Record<string, EntityDefinition[]>
  themesByRevision?: Record<string, AppThemePreset>
  appIcon?: string
  suggestedPrompts?: AgentSuggestion[]
  [key: string]: unknown
}

export type AgentSuggestion = { label: string; prompt: string; description: string }

export type SurfaceProposal = {
  theme?: AppThemePreset
  appIcon?: string
  name: string
  summary: string
  document: FlowDocument
  actionBindings: ActionBinding[]
  entities: EntityDefinition[]
}

export type TaskMessage = {
  message_id: string
  role: "user" | "assistant"
  content: string
  created_at?: string
  author_id?: string | null
  author_name?: string | null
}

export type PendingAction = {
  invocationId: string
  fingerprint: string
}

export type ActiveTaskApp = {
  id: string
  kind: AppOwnerKind
  name: string
  summary: string
  state: StoredAppState
  flow: FlowRuntime
  revisionId: string
  bindings: ActionBinding[]
  entities: EntityDefinition[]
  viewModel: Record<string, unknown>
  viewModelVersion: number
  selectedItems: Record<string, Record<string, unknown> | null>
  searchFilters: Record<string, { screenId: string; collection: string; query: string; fields: string[] }>
  pendingActions: Record<string, PendingAction>
}

export type SavedAppSummary = {
  id: string
  name: string
  summary?: string
}
