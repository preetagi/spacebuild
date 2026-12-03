import { lazy, Suspense, useEffect, useState, type TouchEvent } from "react"
import { AlertCircle, LoaderCircle, Sparkles, Square, Users, X, Zap } from "lucide-react"
import type { SpaceCardDefinition as CardSpec, SpaceDocumentV3, SpaceRole } from "@space-mango/spec"
import { createSpace } from "../api"
import type { BlockRecordWriteResult } from "../BlockRenderer"
import type { CustomWidgetPropsV4 } from "../CustomWidgetFrame"
import { HomePinsTray } from "../HomePinsTray"
import type { DeskLayoutMode } from "./CardDock"
import { CardShell } from "./CardShell"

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
  onToggleCardOpen: (cardId: string) => void
  onExpandTile: (cardId: string) => void
  onSelectMobileCardIndex: (index: number) => void
  onTouchStart: (event: TouchEvent<HTMLDivElement>) => void
  onTouchEnd: (event: TouchEvent<HTMLDivElement>) => void
  onSelectRecord: (cardId: string, rec: SpaceRecord | null) => void
  onBackFromDetail: (card: CardSpec) => void
  onToggleCardOptions: (cardId: string) => void
  onTogglePinCard: (card: CardSpec) => void
  onPopoutCard: (card: CardSpec) => void
  onOpenCardTransfer: (mode: "move" | "copy", card: CardSpec) => void
  onOpenShareMenu: () => void
  onMinimizeCard: (cardId: string) => void
  onSelectCardView: (cardId: string, viewId: string, record?: SpaceRecord) => void
  onOpenDirectAdd: (card: CardSpec) => void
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
  onWidgetAction: (
    cardId: string,
    input: Parameters<NonNullable<CustomWidgetPropsV4["onWidgetAction"]>>[0],
  ) => ReturnType<NonNullable<CustomWidgetPropsV4["onWidgetAction"]>>
  subscribeRecordsUpdated: (listener: (payload: { entityId: string }) => void) => () => void
  onRecordCreatedNotice: () => void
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
      setStarterError(error instanceof Error ? error.message : "Could not launch starter template.")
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
              <AlertCircle size={18} aria-hidden="true" />
              <span>{bannerError}</span>
              <div className="v3-banner-actions">
                <button type="button" className="v3-btn v3-btn--ghost-xs" onClick={props.onRetryLoad}>
                  Try again
                </button>
                <button type="button" className="v3-icon-btn" aria-label="Dismiss error" onClick={props.onDismissError}>
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
          {bannerNotice && (
            <div className="v3-banner v3-banner--notice" role="status" aria-live="polite">
              <span>{bannerNotice}</span>
              <button type="button" className="v3-icon-btn" aria-label="Dismiss notice" onClick={props.onDismissNotice}>
                <X size={15} aria-hidden="true" />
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
              <Users size={14} aria-hidden="true" />
              <span>{joinBusy ? "Joining…" : "Join Space"}</span>
            </button>
            {activeShareInfo.remixable && (
              <button type="button" className="v3-btn v3-btn--primary" disabled={remixBusy} onClick={props.onMakeItYours}>
                <Sparkles size={15} aria-hidden="true" />
                <span>{remixBusy ? "Making it yours…" : "Make it yours"}</span>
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
            <LoaderCircle className="v3-spin" size={20} aria-hidden="true" />
            <span>{shapingLabel || "Opening your Space…"}</span>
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
          <h1 id="v3-day0-heading" className="v3-empty-title">Start with what you want.</h1>
          <p className="v3-empty-subtitle">
            Software should fit you. Describe what you want to organize, track, or share, and your Space takes shape.
          </p>
          <form className="v3-empty-form" onSubmit={(e) => { e.preventDefault(); props.onCreateSpace(newSpacePrompt) }}>
            <label className="v3-sr-only" htmlFor="v3-day0-input">What do you want to make space for?</label>
            <input
              id="v3-day0-input"
              type="text"
              className="v3-empty-input"
              placeholder="Help me plan meals for the week…"
              value={newSpacePrompt}
              onChange={(e) => props.onNewSpacePromptChange(e.target.value)}
              disabled={newSpaceBusy}
            />
            <button type="submit" className="v3-btn v3-btn--primary" disabled={newSpaceBusy || !newSpacePrompt.trim()}>
              {newSpaceBusy ? "Shaping…" : "Create Space"}
            </button>
          </form>
          <div className="v3-starter-chips">
            {STARTER_IDEAS.map((idea) => (
              <button key={idea} type="button" className="v3-starter-chip" disabled={newSpaceBusy || Boolean(starterBusyId)} onClick={() => props.onCreateSpace(idea)}>
                {idea}
              </button>
            ))}
          </div>
          <div className="v3-starter-templates-section" aria-label="1-Click Starter Templates">
            <div className="v3-starter-templates-header">
              <Zap size={14} aria-hidden="true" />
              <span>Or launch an instant 1-click starter</span>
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
                      {isBusy ? `Opening ${template.title}…` : template.title}
                    </strong>
                    <span className="v3-starter-template-subtitle">{template.subtitle}</span>
                  </button>
                )
              })}
            </div>
          </div>
        </section>
      ) : openCards.length === 0 && minimizedCards.length === 0 ? (
        <section className="v3-empty-desk" aria-label="No Cards open">
          <h1 className="v3-empty-desk-title">All Cards are hidden</h1>
          <p className="v3-empty-desk-copy">
            Open a Card from <strong>Space ▾</strong> top-left{showNebula ? " or ask Nebula below" : ""}.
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
                      <Square size={14} className="v3-living-tile-expand-cue" aria-hidden="true" />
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
            const renderCardShell = (card: CardSpec, index: number, forceMobileVisible = false) => (
              <CardShell
                key={card.id}
                card={card}
                spaceDetail={spaceDetail}
                activeDocument={activeDocument}
                visibleCards={visibleCards}
                access={cardAccessForRole(card, currentRole)}
                activeViewId={spaceDetail.desk.activeViewMap[card.id] ?? card.defaultViewId}
                isFocused={focusedCardId === card.id}
                isMobileVisible={forceMobileVisible || index === Math.min(mobileCardIndex, renderedDesktopCards.length - 1)}
                showNebula={showNebula}
                isShareView={Boolean(shareToken)}
                isPinned={props.isCardPinned(spaceDetail.space.id, card.id)}
                optionsMenuOpen={cardOptionsOpenId === card.id}
                canMoveCard={
                  !shareToken &&
                  canShapeRole(currentRole) &&
                  spaces.some((s) => s.id !== spaceDetail.space.id && canShapeRole(s.role))
                }
                canCopyCard={!shareToken && spaces.some((s) => canShapeRole(s.role))}
                resolvedThemeKey={resolvedThemeKey}
                actorId={actorId}
                selectedRecord={selectedRecordsByCard[card.id] ?? null}
                pollsById={pollsById}
                onSelectRecord={(rec) => props.onSelectRecord(card.id, rec)}
                onBackFromDetail={() => props.onBackFromDetail(card)}
                onToggleOptionsMenu={() => props.onToggleCardOptions(card.id)}
                onTogglePin={() => props.onTogglePinCard(card)}
                onPopout={() => props.onPopoutCard(card)}
                onOpenTransfer={(mode) => props.onOpenCardTransfer(mode, card)}
                onOpenShare={props.onOpenShareMenu}
                onMinimize={() => props.onMinimizeCard(card.id)}
                onHide={() => props.onToggleCardOpen(card.id)}
                onSelectView={(viewId, rec) => props.onSelectCardView(card.id, viewId, rec)}
                onNavigateCard={(targetCardId, targetViewId) => {
                  const target = visibleCards.find((c) => c.id === targetCardId)
                  if (!target) return
                  props.onExpandTile(target.id)
                  props.onSelectCardView(target.id, targetViewId ?? target.defaultViewId)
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
                onCreateRecord={props.onCreateRecord}
                onUpdateRecord={props.onUpdateRecord}
                onDeleteRecord={props.onDeleteRecord}
                onExportCsv={props.onExportCsv}
                onRunAiTask={props.onRunAiTask}
                onToggleReaction={props.onToggleReaction}
                onDocSaved={props.onDocSaved}
                onCelebrateCompanion={props.onCelebrateCompanion}
                onPollUpdated={props.onPollUpdated}
                onVotePoll={props.onVotePoll}
                onClosePoll={props.onClosePoll}
                onRunQuery={props.onRunQuery}
                onWidgetAction={(input) => props.onWidgetAction(card.id, input)}
                subscribeRecordsUpdated={props.subscribeRecordsUpdated}
                onRecordCreatedNotice={props.onRecordCreatedNotice}
              />
            )
            return effectiveLayoutMode === "canvas" ? (
              <Suspense fallback={<div className="v3-muted-note">Opening canvas…</div>}>
                <LazyInfiniteCanvas
                  key={spaceDetail.space.id}
                  spaceId={spaceDetail.space.id}
                  activeSpaceName={spaceDetail.space.name}
                  spaces={spaces}
                  cards={openCards}
                  focusedCardId={focusedCardId}
                  onSelectSpace={props.onSelectSpace}
                  renderCard={(card, idx) => renderCardShell(card, idx, true)}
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
