import { lazy, Suspense, useEffect, useState, type ReactNode, type TouchEvent } from "react"
import { AlertCircle, Copy, LayoutGrid, LoaderCircle, Square, Users, X } from "lucide-react"
import type { SpaceCardDefinition as CardSpec, SpaceDocumentV3, SpaceRole } from "@space-mango/spec"
import { createSpace } from "../api"
import type { BlockRecordWriteResult } from "../BlockRenderer"
import type { CustomWidgetPropsV4 } from "../CustomWidgetFrame"
import { HomePinsTray } from "../HomePinsTray"
import type { DeskLayoutMode } from "./CardDock"
import { CardShell } from "./CardShell"
import type { CanvasSpaceCluster } from "./InfiniteCanvas"

const LazyInfiniteCanvas = lazy(() => import("./InfiniteCanvas"))
import {
  STARTER_IDEAS,
  STARTER_TEMPLATES,
  canShapeRole,
  cardAccessForRole,
  resolveAppIconSrc,
  resolveEffectiveLayoutMode,
  type StarterTemplate,
} from "./desk-helpers"
export { resolveEffectiveLayoutMode } from "./desk-helpers"

const MOBILE_VIEWPORT_MEDIA_QUERY = "(max-width: 767px)"

function readIsMobileViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false
  }
  return window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY).matches
}
import type {
  CanvasPoint,
  HomePinItem,
  PollData,
  QueryResult,
  ShareLinkInfo,
  SpaceDetailResponse,
  SpaceRecord,
  SpaceSummary,
} from "./ui-types"

export type DeskCanvasProps = {
  layoutMode: DeskLayoutMode
  onChangeLayoutMode: (mode: DeskLayoutMode) => void
  loading: boolean
  shapingLabel: string
  bannerError: string
  bannerNotice: string
  activeShareInfo: ShareLinkInfo | null
  shareToken: string
  joinBusy: boolean
  remixBusy: boolean
  homePins: HomePinItem[]
  pinBusyId: string | null
  spaceDetail: SpaceDetailResponse | null
  activeDocument: SpaceDocumentV3 | null
  currentRole: SpaceRole
  showNebula: boolean
  visibleCards: CardSpec[]
  openCards: CardSpec[]
  minimizedCards: CardSpec[]
  renderedDesktopCards: CardSpec[]
  focusedCardId: string | null
  mobileCardIndex: number
  desktopGridClass: string
  newSpacePrompt: string
  newSpaceBusy: boolean
  spaces: SpaceSummary[]
  cardOptionsOpenId: string | null
  resolvedThemeKey: string
  actorId?: string
  selectedRecordsByCard: Record<string, SpaceRecord | null>
  pollsById: Record<string, PollData>
  isCardPinned: (spaceId: string, cardId: string) => boolean
  onRetryLoad: () => void
  onDismissError: () => void
  onDismissNotice: () => void
  onJoinSharedSpace: () => void
  onMakeItYours: () => void
  onOpenHomePin: (pin: HomePinItem) => void
  onUnpinHomeCard: (pinId: string) => void
  onReorderHomePins: (orderedIds: string[]) => void
  onCancelLoad: () => void
  onNewSpacePromptChange: (value: string) => void
  onCreateSpace: (prompt: string) => void
  onSelectSpace: (spaceId: string) => void
  onToggleCardOpen: (cardId: string, targetSpaceId?: string) => void
  onExpandTile: (cardId: string, targetSpaceId?: string) => void
  onSelectMobileCardIndex: (index: number) => void
  onTouchStart: (event: TouchEvent<HTMLDivElement>) => void
  onTouchEnd: (event: TouchEvent<HTMLDivElement>) => void
  onSelectRecord: (cardId: string, rec: SpaceRecord | null) => void
  onBackFromDetail: (card: CardSpec, targetSpaceId?: string) => void
  onToggleCardOptions: (cardId: string) => void
  onTogglePinCard: (card: CardSpec) => void
  onPopoutCard: (card: CardSpec) => void
  onOpenCardTransfer: (mode: "move" | "copy", card: CardSpec) => void
  onOpenShareMenu: () => void
  onMinimizeCard: (cardId: string, targetSpaceId?: string) => void
  onSelectCardView: (
    cardId: string,
    viewId: string,
    record?: SpaceRecord,
    targetSpaceId?: string,
  ) => void
  onOpenDirectAdd: (card: CardSpec) => void
  onCreateRecord: (
    entityId: string,
    values: Record<string, unknown>,
    targetSpaceId?: string,
  ) => Promise<BlockRecordWriteResult>
  onUpdateRecord: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
    targetSpaceId?: string,
  ) => Promise<BlockRecordWriteResult>
  onDeleteRecord: (entityId: string, recordId: string, targetSpaceId?: string) => Promise<void>
  onExportCsv: (entityId: string, targetSpaceId?: string) => Promise<void>
  onRunAiTask: (
    taskId: string,
    input: Record<string, unknown>,
    targetSpaceId?: string,
  ) => Promise<Record<string, unknown>>
  onToggleReaction: (
    cardId: string,
    emoji: string,
    cheer?: boolean,
    targetSpaceId?: string,
  ) => Promise<void>
  onDocSaved: () => void
  onCelebrateCompanion: () => void
  onPollUpdated: (poll: PollData) => void
  onVotePoll: (
    spaceId: string,
    pollId: string,
    optionIds: string[],
    targetSpaceId?: string,
  ) => Promise<void>
  onClosePoll: (spaceId: string, pollId: string) => Promise<void>
  onRunQuery: (queryId: string, targetSpaceId?: string) => Promise<QueryResult>
  onWidgetAction: (
    cardId: string,
    input: Parameters<NonNullable<CustomWidgetPropsV4["onWidgetAction"]>>[0],
    targetSpaceId?: string,
  ) => ReturnType<NonNullable<CustomWidgetPropsV4["onWidgetAction"]>>
  subscribeRecordsUpdated: (listener: (payload: { entityId: string }) => void) => () => void
  onRecordCreatedNotice: () => void
  canvasClusters?: CanvasSpaceCluster[]
  canvasPan?: CanvasPoint
  canvasZoom?: number
  canvasPanAnimating?: boolean
  onCanvasPanChange?: (pan: CanvasPoint) => void
  onCanvasZoomChange?: (zoom: number) => void
  onCanvasPanAnimatingChange?: (animating: boolean) => void
  onFocusCanvasSpace?: (spaceId: string) => void
  onRemoveCanvasSpace?: (spaceId: string) => void
  onFitAllCanvas?: (viewportSize: { width: number; height: number }) => void
  renderCardForSpace?: (
    spaceDetail: SpaceDetailResponse,
    card: CardSpec,
    index: number,
  ) => ReactNode
  canvasLayoutRevision?: number
}

export function DeskCanvas(props: DeskCanvasProps) {
  const {
    loading,
    shapingLabel,
    bannerError,
    bannerNotice,
    activeShareInfo,
    shareToken,
    joinBusy,
    remixBusy,
    homePins,
    pinBusyId,
    spaceDetail,
    activeDocument,
    currentRole,
    showNebula,
    visibleCards,
    openCards,
    minimizedCards,
    renderedDesktopCards,
    focusedCardId,
    mobileCardIndex,
    desktopGridClass,
    newSpacePrompt,
    newSpaceBusy,
    spaces,
    cardOptionsOpenId,
    resolvedThemeKey,
    actorId,
    selectedRecordsByCard,
    pollsById,
  } = props

  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(readIsMobileViewport)
  const [starterBusyId, setStarterBusyId] = useState<string | null>(null)
  const [starterError, setStarterError] = useState<string>("")

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const mql = window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY)
    const sync = () => setIsMobileViewport(mql.matches)
    sync()
    if (typeof mql.addEventListener === "function") {
      mql.addEventListener("change", sync)
      return () => mql.removeEventListener("change", sync)
    }
    mql.addListener(sync)
    return () => mql.removeListener(sync)
  }, [])

  const effectiveLayoutMode = resolveEffectiveLayoutMode(props.layoutMode, isMobileViewport)

  async function handleSelectStarterTemplate(template: StarterTemplate) {
    if (newSpaceBusy || starterBusyId) return
    setStarterBusyId(template.id)
    setStarterError("")
    try {
      const created = await createSpace(
        template.document as unknown as Parameters<typeof createSpace>[0],
        { actorId },
      )
      props.onSelectSpace(created.space.id)
    } catch (error) {
      setStarterError(error instanceof Error ? error.message : "Could not launch starter template")
    } finally {
      setStarterBusyId(null)
    }
  }

  return (
    <main className="v3-desk-main" aria-busy={loading || Boolean(shapingLabel)}>
      {(bannerError || bannerNotice) && (
        <div className="v3-banners">
          {bannerError && (
            <div className="v3-banner v3-banner--error" role="alert">
              <AlertCircle size={18} strokeWidth={1.5} aria-hidden="true" />
              <span>{bannerError}</span>
              <div className="v3-banner-actions">
                <button type="button" className="v3-btn v3-btn--ghost-xs" onClick={props.onRetryLoad}>
                  Try again
                </button>
                <button type="button" className="v3-icon-btn" aria-label="Dismiss error" onClick={props.onDismissError}>
                  <X size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          {bannerNotice && (
            <div className="v3-banner v3-banner--notice" role="status" aria-live="polite">
              <span>{bannerNotice}</span>
              <button type="button" className="v3-icon-btn" aria-label="Dismiss notice" onClick={props.onDismissNotice}>
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {activeShareInfo && shareToken && (
        <div className="v3-shared-remix-bar">
          <div className="v3-shared-remix-copy">
            <span className="v3-remix-badge">Shared via Space Mango</span>
            <span>
              {activeShareInfo.remixable
                ? "Join this shared Space or clone the layout into your own workspace."
                : "Join this shared Space to stay synced with the team."}
            </span>
          </div>
          <div className="v3-member-controls">
            <button type="button" className="v3-btn v3-btn--ghost-xs" disabled={joinBusy} onClick={props.onJoinSharedSpace}>
              <Users size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>{joinBusy ? "Joining" : "Join Space"}</span>
            </button>
            {activeShareInfo.remixable && (
              <button type="button" className="v3-btn v3-btn--primary" disabled={remixBusy} onClick={props.onMakeItYours}>
                <Copy size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>{remixBusy ? "Making it yours" : "Make it yours"}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {!shareToken && homePins.length > 0 && (
        <HomePinsTray
          pins={homePins}
          activeSpaceId={spaceDetail?.space.id ?? null}
          busyPinId={pinBusyId}
          onOpenPin={props.onOpenHomePin}
          onUnpin={props.onUnpinHomeCard}
          onReorder={props.onReorderHomePins}
        />
      )}

      {loading || shapingLabel ? (
        <section className="v3-skeleton-stage" aria-label="Loading Space">
          <div className="v3-skeleton-status">
            <LoaderCircle className="v3-spin" size={18} strokeWidth={1.5} aria-hidden="true" />
            <span>{shapingLabel || "Opening your Space"}</span>
            <button type="button" className="v3-btn v3-btn--ghost-xs" onClick={props.onCancelLoad}>
              Cancel
            </button>
          </div>
          <div className="v3-cards-grid v3-cards-grid--two">
            <div className="v3-skeleton-card" />
            <div className="v3-skeleton-card" />
          </div>
        </section>
      ) : !spaceDetail || !activeDocument ? (
        <section className="v3-empty-hero" aria-labelledby="v3-day0-heading">
          <div className="v3-celestial-orbit" aria-hidden="true">
            <img src="/brand/space-mango-orbit.png" alt="Space Mango" className="v3-day0-brand-orbit" />
          </div>
          <h1 id="v3-day0-heading" className="v3-empty-title">Start with what you want</h1>
          <p className="v3-empty-subtitle">
            Software should fit you. Describe what you want to organize, track, or share, and your Space takes shape.
          </p>
          <form className="v3-empty-form" onSubmit={(e) => { e.preventDefault(); props.onCreateSpace(newSpacePrompt) }}>
            <label className="v3-sr-only" htmlFor="v3-day0-input">What do you want to make space for?</label>
            <input
              id="v3-day0-input"
              type="text"
              className="v3-empty-input"
              placeholder="Help me plan meals for the week"
              value={newSpacePrompt}
              onChange={(e) => props.onNewSpacePromptChange(e.target.value)}
              disabled={newSpaceBusy}
            />
            <button type="submit" className="v3-btn v3-btn--primary" disabled={newSpaceBusy || !newSpacePrompt.trim()}>
              {newSpaceBusy ? "Shaping" : "Create Space"}
            </button>
          </form>
          <div className="v3-starter-chips">
            {STARTER_IDEAS.map((idea) => (
              <button key={idea} type="button" className="v3-starter-chip" disabled={newSpaceBusy || Boolean(starterBusyId)} onClick={() => props.onCreateSpace(idea)}>
                {idea}
              </button>
            ))}
          </div>
          <div className="v3-starter-templates-section" aria-label="Templates">
            <div className="v3-starter-templates-header">
              <LayoutGrid size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>Templates</span>
            </div>
            {starterError && (
              <p className="v3-starter-error" role="alert">
                {starterError}
              </p>
            )}
            <div className="v3-starter-templates">
              {STARTER_TEMPLATES.map((template) => {
                const isBusy = starterBusyId === template.id
                return (
                  <button
                    key={template.id}
                    type="button"
                    className="v3-starter-template-card"
                    data-starter-id={template.id}
                    disabled={newSpaceBusy || Boolean(starterBusyId)}
                    onClick={() => void handleSelectStarterTemplate(template)}
                  >
                    <div className="v3-starter-template-top">
                      <img
                        src={resolveAppIconSrc(template.icon)}
                        alt=""
                        className="v3-starter-template-icon"
                        onError={(e) => {
                          e.currentTarget.src = "/brand/space-mango-orbit.png"
                        }}
                      />
                      <span className="v3-starter-template-badge">{template.badge}</span>
                    </div>
                    <strong className="v3-starter-template-title">
                      {isBusy ? `Opening ${template.title}` : template.title}
                    </strong>
                    <span className="v3-starter-template-subtitle">{template.subtitle}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      ) : openCards.length === 0 &&
        minimizedCards.length === 0 &&
        !(
          effectiveLayoutMode === "canvas" &&
          props.canvasClusters &&
          props.canvasClusters.some((cluster) => cluster.cards.length > 0)
        ) ? (
        <section className="v3-empty-desk" aria-label="No Cards open">
          <h1 className="v3-empty-desk-title">All Cards are hidden</h1>
          <p className="v3-empty-desk-copy">
            Open a Card from the <strong>Space</strong> menu top-left{showNebula ? " or ask Nebula below" : ""}
          </p>
          {visibleCards.length > 0 && (
            <div className="v3-starter-chips">
              {visibleCards.map((card) => (
                <button key={card.id} type="button" className="v3-btn v3-btn--soft" onClick={() => props.onToggleCardOpen(card.id)}>
                  Open {card.title}
                </button>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="v3-stage" aria-label={activeDocument.name}>
          {minimizedCards.length > 0 && (
            <div className="v3-living-tiles-dock" role="region" aria-label="Minimized Living Tiles">
              {minimizedCards.map((tileCard) => {
                const firstEntityId = Object.keys(activeDocument.entities || {})[0]
                const count = firstEntityId ? (spaceDetail.recordsByEntity[firstEntityId] || []).length : 0
                const statusLine =
                  tileCard.minimizedTile?.statusLine ||
                  tileCard.minimizedTile?.statusText ||
                  (count > 0 ? `${count} items in this Space` : tileCard.subtitle || "Ready to check in")
                return (
                  <button
                    key={tileCard.id}
                    type="button"
                    className="v3-living-tile"
                    data-card-surface="tinted"
                    onClick={() => props.onExpandTile(tileCard.id)}
                    aria-label={`Expand ${tileCard.title} living tile`}
                  >
                    <div className="v3-living-tile-header">
                      <img
                        src={resolveAppIconSrc(tileCard.icon, spaceDetail.space.icon)}
                        alt=""
                        className="v3-living-tile-icon"
                        onError={(e) => {
                          e.currentTarget.src = "/brand/space-mango-orbit.png"
                        }}
                      />
                      <Square size={16} strokeWidth={1.5} className="v3-living-tile-expand-cue" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="v3-living-tile-title">{tileCard.title}</h3>
                      <p className="v3-living-tile-status">{statusLine}</p>
                    </div>
                    <div className="v3-living-tile-footer">
                      <span className="v3-living-tile-expand-cue">Click to expand</span>
                    </div>
                  </button>
                )
              })}
            </div>
          )}

          {openCards.length > 1 && (
            <div className="v3-mobile-switcher" role="tablist" aria-label="Open Cards">
              {openCards.map((card, index) => {
                const selected = index === Math.min(mobileCardIndex, openCards.length - 1)
                return (
                  <button
                    key={card.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    className={`v3-mobile-tab ${selected ? "v3-mobile-tab--active" : ""}`}
                    onClick={() => props.onSelectMobileCardIndex(index)}
                  >
                    {card.title}
                  </button>
                )
              })}
            </div>
          )}

          {(() => {
            const renderCardShellForSpace = (
              targetDetail: SpaceDetailResponse,
              card: CardSpec,
              index: number,
              forceMobileVisible = false,
            ) => {
              const targetSpaceId = targetDetail.space.id
              const isPrimarySpace = targetSpaceId === spaceDetail.space.id
              const targetRole: SpaceRole = isPrimarySpace
                ? currentRole
                : (targetDetail.space.role ?? "owner")
              const targetShowNebula = isPrimarySpace
                ? showNebula
                : targetRole === "owner" || targetRole === "editor"
              const targetDocument: SpaceDocumentV3 = isPrimarySpace
                ? activeDocument
                : targetShowNebula && targetDetail.hasDraft && targetDetail.draftDocument
                  ? targetDetail.draftDocument
                  : targetDetail.document
              const targetVisibleCards = isPrimarySpace
                ? visibleCards
                : targetDocument.cards.filter((c) => cardAccessForRole(c, targetRole) !== "none")
              const targetFocusedCardId = isPrimarySpace
                ? focusedCardId
                : (targetDetail.desk.focusedCardId ?? null)
              const targetThemeKey = isPrimarySpace
                ? resolvedThemeKey
                : typeof targetDocument.theme === "string"
                  ? targetDocument.theme
                  : (targetDocument.theme as { preset?: string } | undefined)?.preset || "cream"

              return (
                <CardShell
                  key={`${targetSpaceId}:${card.id}`}
                  card={card}
                  spaceDetail={targetDetail}
                  activeDocument={targetDocument}
                  visibleCards={targetVisibleCards}
                  access={cardAccessForRole(card, targetRole)}
                  activeViewId={targetDetail.desk.activeViewMap[card.id] ?? card.defaultViewId}
                  isFocused={targetFocusedCardId === card.id}
                  isMobileVisible={
                    forceMobileVisible ||
                    index === Math.min(mobileCardIndex, renderedDesktopCards.length - 1)
                  }
                  showNebula={targetShowNebula}
                  isShareView={Boolean(shareToken)}
                  isPinned={props.isCardPinned(targetSpaceId, card.id)}
                  optionsMenuOpen={isPrimarySpace && cardOptionsOpenId === card.id}
                  canMoveCard={
                    !shareToken &&
                    canShapeRole(targetRole) &&
                    spaces.some((s) => s.id !== targetSpaceId && canShapeRole(s.role))
                  }
                  canCopyCard={!shareToken && spaces.some((s) => canShapeRole(s.role))}
                  resolvedThemeKey={targetThemeKey}
                  actorId={actorId}
                  selectedRecord={selectedRecordsByCard[card.id] ?? null}
                  pollsById={pollsById}
                  onSelectRecord={(rec) => props.onSelectRecord(card.id, rec)}
                  onBackFromDetail={() => props.onBackFromDetail(card, targetSpaceId)}
                  onToggleOptionsMenu={() => props.onToggleCardOptions(card.id)}
                  onTogglePin={() => props.onTogglePinCard(card)}
                  onPopout={() => props.onPopoutCard(card)}
                  onOpenTransfer={(mode) => props.onOpenCardTransfer(mode, card)}
                  onOpenShare={props.onOpenShareMenu}
                  onMinimize={() => props.onMinimizeCard(card.id, targetSpaceId)}
                  onHide={() => props.onToggleCardOpen(card.id, targetSpaceId)}
                  onSelectView={(viewId, rec) =>
                    props.onSelectCardView(card.id, viewId, rec, targetSpaceId)
                  }
                  onNavigateCard={(targetCardId, targetViewId) => {
                    const target = targetVisibleCards.find((c) => c.id === targetCardId)
                    if (!target) return
                    props.onExpandTile(target.id, targetSpaceId)
                    props.onSelectCardView(
                      target.id,
                      targetViewId ?? target.defaultViewId,
                      undefined,
                      targetSpaceId,
                    )
                    if (effectiveLayoutMode === "sidebar") {
                      window.requestAnimationFrame(() => {
                        document.querySelector(`[data-card-id="${target.id}"]`)?.scrollIntoView({
                          behavior: "smooth",
                          block: "nearest",
                        })
                      })
                    }
                  }}
                  onOpenDirectAdd={() => props.onOpenDirectAdd(card)}
                  onCreateRecord={(entityId, values) =>
                    props.onCreateRecord(entityId, values, targetSpaceId)
                  }
                  onUpdateRecord={(entityId, recordId, values) =>
                    props.onUpdateRecord(entityId, recordId, values, targetSpaceId)
                  }
                  onDeleteRecord={(entityId, recordId) =>
                    props.onDeleteRecord(entityId, recordId, targetSpaceId)
                  }
                  onExportCsv={(entityId) => props.onExportCsv(entityId, targetSpaceId)}
                  onRunAiTask={(taskId, input) => props.onRunAiTask(taskId, input, targetSpaceId)}
                  onToggleReaction={(cid, emoji, cheer) =>
                    props.onToggleReaction(cid, emoji, cheer, targetSpaceId)
                  }
                  onDocSaved={props.onDocSaved}
                  onCelebrateCompanion={props.onCelebrateCompanion}
                  onPollUpdated={props.onPollUpdated}
                  onVotePoll={(sid, pollId, optionIds) =>
                    props.onVotePoll(sid, pollId, optionIds, targetSpaceId)
                  }
                  onClosePoll={props.onClosePoll}
                  onRunQuery={(queryId) => props.onRunQuery(queryId, targetSpaceId)}
                  onWidgetAction={(input) => props.onWidgetAction(card.id, input, targetSpaceId)}
                  subscribeRecordsUpdated={props.subscribeRecordsUpdated}
                  onRecordCreatedNotice={props.onRecordCreatedNotice}
                />
              )
            }
            const renderCardShell = (card: CardSpec, index: number, forceMobileVisible = false) =>
              renderCardShellForSpace(spaceDetail, card, index, forceMobileVisible)
            return effectiveLayoutMode === "canvas" ? (
              <Suspense fallback={<div className="v3-muted-note">Opening canvas</div>}>
                <LazyInfiniteCanvas
                  spaceId={spaceDetail.space.id}
                  activeSpaceName={spaceDetail.space.name}
                  spaces={spaces}
                  cards={openCards}
                  focusedCardId={focusedCardId}
                  onSelectSpace={props.onSelectSpace}
                  renderCard={(card, idx) => renderCardShell(card, idx, true)}
                  spaceClusters={props.canvasClusters}
                  pan={props.canvasPan}
                  zoom={props.canvasZoom}
                  panAnimating={props.canvasPanAnimating}
                  onPanChange={props.onCanvasPanChange}
                  onZoomChange={props.onCanvasZoomChange}
                  onPanAnimatingChange={props.onCanvasPanAnimatingChange}
                  onFocusSpace={props.onFocusCanvasSpace}
                  onRemoveSpaceFromCanvas={props.onRemoveCanvasSpace}
                  onFitAll={props.onFitAllCanvas}
                  renderSpaceCard={(targetDetail, card, idx) =>
                    props.renderCardForSpace
                      ? props.renderCardForSpace(targetDetail, card, idx)
                      : renderCardShellForSpace(targetDetail, card, idx, true)
                  }
                  layoutRevision={props.canvasLayoutRevision}
                />
              </Suspense>
            ) : (
              <div className={desktopGridClass} onTouchStart={props.onTouchStart} onTouchEnd={props.onTouchEnd}>
                {renderedDesktopCards.map((card, index) => renderCardShell(card, index))}
              </div>
            )
          })()}
        </section>
      )}
    </main>
  )
}
