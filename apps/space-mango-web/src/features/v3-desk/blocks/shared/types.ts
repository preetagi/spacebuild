import type { ReactNode } from "react"
import type {
  CardAccess as CardAccessLevel,
  SpaceBlock as BlockSpec,
  SpaceDocumentV3,
} from "@space-mango/spec"
import type { CustomWidgetPropsV4 } from "../../CustomWidgetFrame"
import type {
  PendingTask,
  PollData,
  QueryResult,
  ReactionSummary,
  SpaceRecord,
} from "../../desk/ui-types"

export type ViewFilterState = {
  search: string
  status: string
  tag: string
  dateFrom: string
  dateTo: string
}

export type BlockRecordWriteResult = {
  status: "saved" | "committed" | "awaiting_approval" | "archived"
  message?: string
  record?: SpaceRecord
  task?: PendingTask
}

export type BlockRendererProps = {
  block: BlockSpec
  cardId: string
  document: SpaceDocumentV3
  access: CardAccessLevel
  recordsByEntity: Record<string, SpaceRecord[]>
  queries: Record<string, QueryResult>
  reactions?: ReactionSummary
  selectedRecord: SpaceRecord | null
  onSelectRecord: (record: SpaceRecord | null) => void
  onCreateRecord: (
    entityId: string,
    values: Record<string, unknown>,
  ) => Promise<BlockRecordWriteResult>
  onUpdateRecord: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
    recordVersion?: number,
  ) => Promise<BlockRecordWriteResult>
  onDeleteRecord: (entityId: string, recordId: string) => Promise<void>
  onOpenDetailView: (detailViewId: string, record: SpaceRecord) => void
  onNavigateCard: (cardId: string, viewId?: string) => void
  onExportCsv: (entityId: string) => Promise<void>
  onRunAiTask: (taskId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>
  onToggleReaction: (cardId: string, emoji: string, cheer?: boolean) => Promise<void>
  onRecordCreated?: () => void
  onOpenAddRecord?: (entityId: string) => void
  onSyncConnectorQuery?: (queryId: string) => Promise<unknown>
  spaceId?: string
  viewId?: string
  readOnly?: boolean
  themeKey?: string
  actorId?: string
  viewFilter?: ViewFilterState
  onViewFilterChange?: (next: ViewFilterState) => void
  onOpenRowDetail?: (entityId: string, record: SpaceRecord) => void
  pollsById?: Record<string, PollData>
  onPollUpdated?: (poll: PollData) => void
  onVotePoll?: (spaceId: string, pollId: string, optionIds: string[]) => Promise<void>
  onClosePoll?: (spaceId: string, pollId: string) => Promise<void>
  onRunQuery?: (queryId: string) => Promise<QueryResult>
  onWidgetAction?: CustomWidgetPropsV4["onWidgetAction"]
  subscribeRecordsUpdated?: CustomWidgetPropsV4["subscribeRecordsUpdated"]
}

export type BlockComponentProps<T extends BlockSpec = BlockSpec> = BlockRendererProps & {
  block: T
  effectiveSpaceId: string
  effectiveReadOnly: boolean
  resolvedThemeKey?: string
  resolvedViewFilter: ViewFilterState
  setResolvedViewFilter: (next: ViewFilterState) => void
  openRowDetail: (entityId: string, record: SpaceRecord) => void
  renderChild: (child: BlockSpec) => ReactNode
}
