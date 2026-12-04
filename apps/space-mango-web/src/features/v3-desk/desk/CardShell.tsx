import { lazy, Suspense, useEffect, useState } from "react"
import { ArrowLeft, ChevronDown, Minus, Plus, X } from "lucide-react"
import type {
  CardAccess as CardAccessLevel,
  SpaceBlock,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
} from "@space-mango/spec"
import {
  BlockRenderer,
  ReactionBarBlock,
  type BlockRecordWriteResult,
} from "../BlockRenderer"
import type { CustomWidgetPropsV4 } from "../CustomWidgetFrame"
import { CompanionCard } from "../CompanionCard"
import { canWriteAccess, resolveAppIconSrc } from "./desk-helpers"
import { CardMenu } from "./CardMenu"
import type { PollData, QueryResult, SpaceDetailResponse, SpaceRecord } from "./ui-types"

const LazyLivingDocCard = lazy(() =>
  import("../LivingDocCard").then((m) => ({ default: m.LivingDocCard })),
)

export type CardShellProps = {
  card: CardSpec
  spaceDetail: SpaceDetailResponse
  activeDocument: SpaceDocumentV3
  visibleCards: CardSpec[]
  access: CardAccessLevel
  activeViewId: string
  isFocused: boolean
  isMobileVisible: boolean
  showNebula: boolean
  isShareView: boolean
  isPinned: boolean
  optionsMenuOpen: boolean
  canMoveCard: boolean
  canCopyCard: boolean
  resolvedThemeKey: string
  actorId?: string
  selectedRecord: SpaceRecord | null
  pollsById: Record<string, PollData>
  onSelectRecord: (rec: SpaceRecord | null) => void
  onBackFromDetail: () => void
  onToggleOptionsMenu: () => void
  onTogglePin: () => void
  onPopout: () => void
  onOpenTransfer: (mode: "move" | "copy") => void
  onOpenShare: () => void
  onMinimize: () => void
  onHide: () => void
  onSelectView: (viewId: string, record?: SpaceRecord) => void
  onNavigateCard: (targetCardId: string, targetViewId?: string) => void
  onOpenDirectAdd: () => void
  onCreateRecord: (entityId: string, values: Record<string, unknown>) => Promise<BlockRecordWriteResult>
  onUpdateRecord: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
  ) => Promise<BlockRecordWriteResult>
  onDeleteRecord: (entityId: string, recordId: string) => Promise<void>
  onExportCsv: (entityId: string) => Promise<void>
  onRunAiTask: (taskId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>
  onToggleReaction: (cardId: string, emoji: string, cheer?: boolean) => Promise<void>
  onDocSaved: () => void
  onCelebrateCompanion: () => void
  onPollUpdated: (poll: PollData) => void
  onVotePoll: (spaceId: string, pollId: string, optionIds: string[]) => Promise<void>
  onClosePoll: (spaceId: string, pollId: string) => Promise<void>
  onRunQuery: (queryId: string) => Promise<QueryResult>
  onWidgetAction: NonNullable<CustomWidgetPropsV4["onWidgetAction"]>
  subscribeRecordsUpdated: (listener: (payload: { entityId: string }) => void) => () => void
  onRecordCreatedNotice: () => void
}

export function CardShell({
  card,
  spaceDetail,
  activeDocument,
  visibleCards,
  access,
  activeViewId,
  isFocused,
  isMobileVisible,
  showNebula,
  isShareView,
  isPinned,
  optionsMenuOpen,
  canMoveCard,
  canCopyCard,
  resolvedThemeKey,
  actorId,
  selectedRecord,
  pollsById,
  onSelectRecord,
  onBackFromDetail,
  onToggleOptionsMenu,
  onTogglePin,
  onPopout,
  onOpenTransfer,
  onOpenShare,
  onMinimize,
  onHide,
  onSelectView,
  onNavigateCard,
  onOpenDirectAdd,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
  onExportCsv,
  onRunAiTask,
  onToggleReaction,
  onDocSaved,
  onCelebrateCompanion,
  onPollUpdated,
  onVotePoll,
  onClosePoll,
  onRunQuery,
  onWidgetAction,
  subscribeRecordsUpdated,
  onRecordCreatedNotice,
}: CardShellProps) {
  const activeView = card.views.find((v) => v.id === activeViewId) ?? card.views[0]
  const isDetailView = activeView?.kind === "detail"
  const hasInlineReactionBar = Boolean(activeView?.blocks?.some((b) => b.type === "reaction-bar"))
  const [collapsed, setCollapsed] = useState(false)
  const needsLegacyOpenUiMigration = Boolean(
    activeView &&
      (!Array.isArray(activeView.blocks) || activeView.blocks.length === 0) &&
      String(activeView.openui || "").trim(),
  )
  const [migratedLegacyView, setMigratedLegacyView] = useState<{
    key: string
    blocks: SpaceBlock[]
  } | null>(null)
  const legacyMigrationKey = activeView
    ? `${card.id}:${activeView.id}:${activeView.openui || ""}`
    : ""

  useEffect(() => {
    if (!needsLegacyOpenUiMigration || !activeView) return
    let cancelled = false
    void import("@space-mango/spec").then(({ migrateLegacyOpenUiView }) => {
      if (cancelled) return
      setMigratedLegacyView({
        key: legacyMigrationKey,
        blocks: migrateLegacyOpenUiView(activeView, activeDocument),
      })
    })
    return () => {
      cancelled = true
    }
  }, [needsLegacyOpenUiMigration, activeView, activeDocument, legacyMigrationKey])

  const cardIconSrc = resolveAppIconSrc(card.icon, spaceDetail.space.icon)

  return (
    <article
      className={`v3-card ${isFocused ? "v3-card--focused" : ""} ${
        collapsed ? "v3-card--collapsed" : ""
      } ${
        isMobileVisible ? "v3-card--mobile-active" : "v3-card--mobile-hidden"
      }`}
      aria-label={card.title}
      data-card-id={card.id}
      data-card-surface={card.surface || "default"}
    >
      <header className="v3-card-header">
        <div className="v3-card-title-row">
          <div className="v3-card-heading-group">
            {isDetailView && (
              <button
                type="button"
                className="v3-btn v3-btn--ghost-xs"
                onClick={onBackFromDetail}
              >
                <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Back</span>
              </button>
            )}
            <img
              src={cardIconSrc}
              alt=""
              className="v3-card-title-icon"
              onError={(e) => {
                e.currentTarget.src = "/brand/space-mango-orbit.png"
              }}
            />
            <h2 className="v3-card-title">{card.title}</h2>
            {showNebula && spaceDetail.hasDraft && (
              <span className="v3-draft-pill">Draft preview</span>
            )}
          </div>

          <div className="v3-card-window-actions">
            <CardMenu
              card={card}
              isOpen={optionsMenuOpen}
              isPinned={isPinned}
              isShareView={isShareView}
              canMoveCard={canMoveCard}
              canCopyCard={canCopyCard}
              onToggleMenu={onToggleOptionsMenu}
              onTogglePin={onTogglePin}
              onPopout={onPopout}
              onOpenTransfer={onOpenTransfer}
              onOpenShare={onOpenShare}
            />
            <button
              type="button"
              className="v3-circle-btn"
              aria-label={collapsed ? `Expand ${card.title}` : `Collapse ${card.title} to deck`}
              aria-expanded={!collapsed}
              title={collapsed ? "Expand Card" : "Collapse Card"}
              onClick={() => setCollapsed((prev) => !prev)}
            >
              <ChevronDown
                size={16}
                strokeWidth={1.5}
                aria-hidden="true"
                style={{ transform: collapsed ? "rotate(-90deg)" : undefined }}
              />
            </button>
            <button
              type="button"
              className="v3-circle-btn"
              aria-label={`Minimize ${card.title} to Living Tile`}
              title="Minimize to Living Tile"
              onClick={onMinimize}
            >
              <Minus size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="v3-circle-btn"
              aria-label={`Hide ${card.title}`}
              title="Hide Card"
              onClick={onHide}
            >
              <X size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          </div>
        </div>

        {!collapsed && (
        <div className="v3-view-tabs" role="tablist" aria-label={`${card.title} views`}>
          {card.views.map((view) => {
            const selected = view.id === activeView?.id
            const showBadge =
              view.kind !== "doc" && view.kind !== "log" && !view.docId && Boolean(view.entityId)
            const recordCount =
              showBadge && view.entityId
                ? spaceDetail.recordsByEntity[view.entityId]?.length ?? 0
                : 0
            return (
              <button
                key={view.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`v3-view-tab ${selected ? "v3-view-tab--active" : ""}`}
                onClick={() => onSelectView(view.id)}
              >
                <span>{view.label}</span>
                {recordCount > 0 && (
                  <span className="v3-badge-count" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {recordCount}
                  </span>
                )}
              </button>
            )
          })}
          {canWriteAccess(access) && (
            <button
              type="button"
              className="v3-btn v3-btn--soft-xs"
              onClick={onOpenDirectAdd}
              style={{ marginLeft: "auto" }}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Add</span>
            </button>
          )}
        </div>
        )}
      </header>

      {!collapsed && (
      <div className="v3-card-body">
        {card.kind === "doc" || card.docId || activeView?.kind === "doc" || activeView?.docId ? (
          <Suspense fallback={<div className="v3-muted-note">Opening document</div>}>
            <LazyLivingDocCard
              spaceId={spaceDetail.space.id}
              docId={activeView?.docId || card.docId || `doc-${card.id}`}
              initialTitle={
                activeView?.docId ? `${card.title} — ${activeView.label}` : card.title
              }
              initialDoc={
                spaceDetail.docsById?.[activeView?.docId || card.docId || `doc-${card.id}`] ?? null
              }
              readOnly={isShareView || access !== "shape"}
              access={access}
              document={activeDocument}
              recordsByEntity={spaceDetail.recordsByEntity}
              queries={spaceDetail.queries}
              reactions={spaceDetail.reactionsByCard[card.id]}
              selectedRecord={selectedRecord}
              onSelectRecord={onSelectRecord}
              onCreateRecord={onCreateRecord}
              onUpdateRecord={onUpdateRecord}
              onDeleteRecord={onDeleteRecord}
              onOpenDetailView={(detailViewId, record) => onSelectView(detailViewId, record)}
              onNavigateCard={(targetCardId, targetViewId) => {
                const target = visibleCards.find((c) => c.id === targetCardId)
                if (!target) return
                onNavigateCard(target.id, targetViewId ?? target.defaultViewId)
              }}
              onExportCsv={onExportCsv}
              onRunAiTask={onRunAiTask}
              onToggleReaction={onToggleReaction}
              onDocSaved={onDocSaved}
            />
          </Suspense>
        ) : card.kind === "companion" ? (
          <CompanionCard
            spaceId={spaceDetail.space.id}
            companion={activeDocument.companion}
            onCelebrate={onCelebrateCompanion}
          />
        ) : activeView ? (
          (() => {
            const resolvedBlocks =
              Array.isArray(activeView.blocks) && activeView.blocks.length > 0
                ? activeView.blocks
                : needsLegacyOpenUiMigration && migratedLegacyView?.key === legacyMigrationKey
                  ? migratedLegacyView.blocks
                  : []
            return resolvedBlocks.length > 0 ? (
              resolvedBlocks.map((block) => (
                <BlockRenderer
                  key={block.id}
                  block={block}
                  spaceId={spaceDetail.space.id}
                  viewId={activeView.id}
                  cardId={card.id}
                  document={activeDocument}
                  access={access}
                  readOnly={isShareView || !canWriteAccess(access)}
                  themeKey={resolvedThemeKey}
                  actorId={actorId}
                  recordsByEntity={spaceDetail.recordsByEntity}
                  queries={spaceDetail.queries}
                  reactions={spaceDetail.reactionsByCard[card.id]}
                  selectedRecord={selectedRecord}
                  onSelectRecord={onSelectRecord}
                  onCreateRecord={onCreateRecord}
                  onUpdateRecord={onUpdateRecord}
                  onDeleteRecord={onDeleteRecord}
                  onOpenDetailView={(detailViewId, record) => onSelectView(detailViewId, record)}
                  onNavigateCard={(targetCardId, targetViewId) => {
                    const target = visibleCards.find((c) => c.id === targetCardId)
                    if (!target) return
                    onNavigateCard(target.id, targetViewId ?? target.defaultViewId)
                  }}
                  onExportCsv={onExportCsv}
                  onRunAiTask={onRunAiTask}
                  onToggleReaction={onToggleReaction}
                  pollsById={pollsById}
                  onPollUpdated={onPollUpdated}
                  onVotePoll={onVotePoll}
                  onClosePoll={onClosePoll}
                  onRunQuery={onRunQuery}
                  onWidgetAction={onWidgetAction}
                  subscribeRecordsUpdated={subscribeRecordsUpdated}
                  onRecordCreated={() => {
                    if (activeView.id !== card.defaultViewId) {
                      onSelectView(card.defaultViewId)
                    }
                    onRecordCreatedNotice()
                  }}
                />
              ))
            ) : (
              <p className="v3-muted-note">This Card view is ready</p>
            )
          })()
        ) : (
          <p className="v3-muted-note">This Card has no views yet</p>
        )}
      </div>
      )}

      {!collapsed && card.social?.reactionsEnabled !== false && !hasInlineReactionBar && (
        <footer className="v3-card-footer">
          <ReactionBarBlock
            cardId={card.id}
            reactions={spaceDetail.reactionsByCard[card.id]}
            onToggleReaction={onToggleReaction}
          />
        </footer>
      )}

      {!collapsed && visibleCards.length > 1 && (
        <nav className="v3-card-bottom-nav" aria-label={`Switch cards in ${spaceDetail.space.name}`}>
          {visibleCards.map((sibling) => {
            const isCurrent = sibling.id === card.id
            return (
              <button
                key={sibling.id}
                type="button"
                className={`v3-card-bottom-nav-item ${isCurrent ? "v3-card-bottom-nav-item--active" : ""}`}
                aria-current={isCurrent ? "page" : undefined}
                title={sibling.title}
                onClick={() => {
                  if (!isCurrent) onNavigateCard(sibling.id, sibling.defaultViewId)
                }}
              >
                <img
                  src={resolveAppIconSrc(sibling.icon, spaceDetail.space.icon)}
                  alt=""
                  className="v3-card-bottom-nav-icon"
                  onError={(e) => {
                    e.currentTarget.src = "/brand/space-mango-orbit.png"
                  }}
                />
                <span className="v3-card-bottom-nav-label">{sibling.title}</span>
              </button>
            )
          })}
        </nav>
      )}
    </article>
  )
}
