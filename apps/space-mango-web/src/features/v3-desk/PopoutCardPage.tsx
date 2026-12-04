import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import {
  AlertCircle,
  ArrowLeft,
  ChevronDown,
  LoaderCircle,
  Maximize2,
  Minimize2,
  Plus,
  RotateCcw,
  X,
} from "lucide-react"
import {
  createRecord,
  deleteRecord,
  downloadEntityCsv,
  getSpace,
  listSpacePolls,
  runAiTask,
  runQuery,
  toggleReaction,
  updateRecord,
} from "./api"
import {
  migrateLegacyOpenUiView,
  type CardAccess as CardAccessLevel,
  type SpaceCardDefinition as CardSpec,
  type SpaceDocumentV3,
  type SpaceRole,
} from "@space-mango/spec"
import { BlockRenderer, ReactionBarBlock } from "./BlockRenderer"
import { CompanionCard } from "./CompanionCard"
import { ShortcutHelpModal } from "./desk/ShortcutHelpModal"
import { useKeyboardShortcuts } from "./desk/useKeyboardShortcuts"
import { useRealtimeSpace } from "./desk/useRealtimeSpace"
import { useSpaceEventStream } from "./useSpaceEventStream"
import type { PresenceMember } from "./realtime"

const LazyLivingDocCard = lazy(() =>
  import("./LivingDocCard").then((m) => ({ default: m.LivingDocCard })),
)
const LazyCommandPalette = lazy(() =>
  import("./desk/CommandPalette").then((m) => ({ default: m.CommandPalette })),
)
import type {
  PollData,
  QueryResult,
  SpaceDetailResponse,
  SpaceDocRecord,
  SpaceRecord,
} from "./desk/ui-types"
import "./v3-desk.css"

export type PopoutCardPageProps = {
  spaceId: string
  cardId: string
  onBackToSpace?: () => void
}

const DEFAULT_SPACE_ICON = "/assets/app-icons/home.svg"
const BRAND_ORBIT_FALLBACK = "/brand/space-mango-orbit.png"

const POPOUT_STYLES = `
:where(.v3-popout-desk) {
  flex-direction: column;
}
:where(.v3-popout-header) {
  position: sticky;
  top: 0;
  z-index: 35;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px clamp(16px, 3vw, 28px);
  border-bottom: 1px solid var(--sm-border, #E4DED2);
  background: var(--sm-bg, #FAF7F0);
}
:where(.v3-popout-header-left),
:where(.v3-popout-header-right) {
  display: inline-flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}
:where(.v3-popout-space-wrap) {
  position: relative;
}
:where(.v3-popout-pill) {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  min-height: 40px;
  padding: 8px 12px;
  border: 1px solid var(--sm-border, #E4DED2);
  border-radius: 8px;
  background: var(--sm-surface, #FFFFFF);
  color: var(--sm-ink, #0F1D3A);
  font-size: 0.85rem;
  font-weight: 500;
  box-shadow: var(--sm-shadow-soft, 0 1px 3px rgba(0, 0, 0, 0.05));
  cursor: pointer;
}
:where(.v3-popout-pill:hover) {
  border-color: var(--sm-border-strong, #CFC6B6);
}
:where(.v3-popout-pill-label) {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:where(.v3-popout-tag) {
  display: inline-flex;
  align-items: center;
  min-height: 32px;
  padding: 4px 12px;
  border-radius: 6px;
  background: var(--sm-surface-tinted, #F4EFE6);
  border: 1px solid var(--sm-border, #E4DED2);
  color: var(--sm-ink-muted, #53627A);
  font-size: 0.76rem;
  font-weight: 500;
}
:where(.v3-popout-menu) {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 45;
  width: min(300px, calc(100vw - 32px));
  max-height: 68dvh;
  overflow-y: auto;
  padding: 12px;
  border-radius: 16px;
  border: 1px solid var(--sm-border, #E4DED2);
  background: var(--sm-surface, #FFFFFF);
  color: var(--sm-ink, #0F1D3A);
  box-shadow: var(--sm-shadow-elevated, 0 8px 24px rgba(0, 0, 0, 0.08));
}
:where(.v3-popout-menu-list) {
  list-style: none;
  margin: 8px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
:where(.v3-popout-main) {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px clamp(16px, 3vw, 32px) 48px;
}
:where(.v3-popout-card-shell) {
  max-width: 960px;
  margin: 0 auto;
  width: 100%;
}
:where(.v3-popout-card--expanded) {
  max-width: 1240px;
  width: 100%;
  margin: 0 auto;
}
`

function resolveAppIconSrc(icon?: string | null, fallbackSrc = DEFAULT_SPACE_ICON): string {
  const clean = typeof icon === "string" ? icon.trim() : ""
  if (!clean || clean === "orbit") return fallbackSrc
  if (clean.startsWith("/") || clean.startsWith("https://") || clean.startsWith("http://")) {
    return clean
  }
  const slug = clean.replace(/\.svg$/i, "").replace(/[^a-zA-Z0-9_-]/g, "")
  if (slug === "mango") return "/brand/space-mango-orbit.png"
  return slug ? `/assets/app-icons/${slug}.svg` : fallbackSrc
}

function cardAccessForRole(card: CardSpec, role: SpaceRole): CardAccessLevel {
  return card.permissions[role] ?? "none"
}

function canWriteAccess(access: CardAccessLevel): boolean {
  return access === "use" || access === "shape"
}

function resolveCardPrimaryEntityId(
  card: CardSpec,
  activeView: CardSpec["views"][number] | undefined,
  document: SpaceDocumentV3 | null,
): string | null {
  if (activeView?.entityId && document?.entities[activeView.entityId]) {
    return activeView.entityId
  }
  for (const block of activeView?.blocks ?? []) {
    if ("entityId" in block.props && typeof block.props.entityId === "string" && document?.entities[block.props.entityId]) {
      return block.props.entityId
    }
  }
  for (const view of card.views) {
    if (view.entityId && document?.entities[view.entityId]) {
      return view.entityId
    }
  }
  return null
}

/**
 * Standalone single-Card pop-out experience rendered at `/popout/:spaceId/:cardId`
 * with zero sidebars, live record/doc CRUD, query refresh, and full Space theme inheritance.
 */
export function PopoutCardPage({ spaceId, cardId, onBackToSpace }: PopoutCardPageProps) {
  const [spaceDetail, setSpaceDetail] = useState<SpaceDetailResponse | null>(null)
  const [loading, setLoading] = useState(() => Boolean(spaceId && cardId))
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(() =>
    !spaceId || !cardId ? "This Card link is missing its Space or Card details" : "",
  )
  const [notice, setNotice] = useState("")
  const [activeViewId, setActiveViewId] = useState("")
  const [previousViewId, setPreviousViewId] = useState("")
  const [selectedRecord, setSelectedRecord] = useState<SpaceRecord | null>(null)
  const [expanded, setExpanded] = useState(false)
  const [spaceMenuOpen, setSpaceMenuOpen] = useState(false)
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false)
  const [shortcutHelpOpen, setShortcutHelpOpen] = useState(false)

  const [directAddOpen, setDirectAddOpen] = useState(false)
  const [directAddValues, setDirectAddValues] = useState<Record<string, unknown>>({})
  const [directAddBusy, setDirectAddBusy] = useState(false)
  const [pollsById, setPollsById] = useState<Record<string, PollData>>({})

  const spaceDetailRef = useRef<SpaceDetailResponse | null>(spaceDetail)

  useEffect(() => {
    spaceDetailRef.current = spaceDetail
  }, [spaceDetail])

  const currentRole: SpaceRole = spaceDetail?.space.role ?? "owner"
  const showDraft = currentRole === "owner" || currentRole === "editor"

  const activeDocument: SpaceDocumentV3 | null = useMemo(() => {
    if (!spaceDetail) return null
    if (showDraft && spaceDetail.hasDraft && spaceDetail.draftDocument) {
      return spaceDetail.draftDocument
    }
    return spaceDetail.document
  }, [spaceDetail, showDraft])

  const visibleCards = useMemo(() => {
    if (!activeDocument) return []
    return activeDocument.cards.filter((item) => cardAccessForRole(item, currentRole) !== "none")
  }, [activeDocument, currentRole])

  const card = useMemo(() => {
    if (!activeDocument) return null
    return activeDocument.cards.find((item) => item.id === cardId) ?? null
  }, [activeDocument, cardId])

  const access: CardAccessLevel = card ? cardAccessForRole(card, currentRole) : "none"

  const applyLoadedSpace = useCallback(
    (detail: SpaceDetailResponse) => {
      setSpaceDetail(detail)
      setError("")
      const doc =
        (detail.space.role === "owner" || detail.space.role === "editor") &&
        detail.hasDraft &&
        detail.draftDocument
          ? detail.draftDocument
          : detail.document
      const targetCard = doc.cards.find((item) => item.id === cardId)
      if (targetCard) {
        const initialView =
          detail.desk.activeViewMap[targetCard.id] ??
          targetCard.defaultViewId ??
          targetCard.views[0]?.id ??
          ""
        setActiveViewId((current) =>
          current && targetCard.views.some((v) => v.id === current) ? current : initialView,
        )
      }
    },
    [cardId],
  )

  const loadPopoutSpace = useCallback(
    async (opts: { signal?: AbortSignal; quiet?: boolean } = {}) => {
      if (!spaceId || !cardId) {
        setError("This Card link is missing its Space or Card details")
        setLoading(false)
        return
      }
      if (opts.quiet) {
        setRefreshing(true)
      } else {
        setLoading(true)
        setError("")
      }
      try {
        const detail = await getSpace(spaceId, { signal: opts.signal })
        if (opts.signal?.aborted) return
        applyLoadedSpace(detail)
      } catch (err) {
        if (opts.signal?.aborted) return
        const msg = err instanceof Error ? err.message : "Could not open this Card right now"
        setError(msg)
      } finally {
        if (!opts.signal?.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [spaceId, cardId, applyLoadedSpace],
  )

  useEffect(() => {
    if (!spaceId || !cardId) return
    const controller = new AbortController()
    void getSpace(spaceId, { signal: controller.signal })
      .then((detail) => {
        if (controller.signal.aborted) return
        applyLoadedSpace(detail)
      })
      .catch((err) => {
        if (controller.signal.aborted) return
        const msg = err instanceof Error ? err.message : "Could not open this Card right now"
        setError(msg)
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => controller.abort()
  }, [spaceId, cardId, applyLoadedSpace])

  useEffect(() => {
    if (!spaceId || !cardId) return
    const controller = new AbortController()
    void listSpacePolls(spaceId, null, { signal: controller.signal })
      .then((polls) => {
        if (controller.signal.aborted || polls.length === 0) return
        setPollsById((prev) => {
          const next = { ...prev }
          for (const poll of polls) next[poll.id] = poll
          return next
        })
      })
      .catch(() => {
        // Non-fatal
      })
    return () => controller.abort()
  }, [spaceId, cardId])

  useSpaceEventStream({
    spaceId: spaceId || null,
    enabled: Boolean(spaceId && cardId),
    onDelta: (frame) => {
      if (
        frame.event === "STATE_DELTA" ||
        frame.event === "INTERRUPT" ||
        frame.event === "PERMISSION_UPDATED"
      ) {
        void loadPopoutSpace({ quiet: true })
      }
    },
    onAccessRevoked: (payload) => {
      const msg =
        typeof payload.message === "string" && payload.message
          ? payload.message
          : "Your access to this Space was updated"
      setError(msg)
    },
  })

  useEffect(() => {
    if (!card || !spaceDetail) return
    const prevTitle = document.title
    document.title = `${card.title} · ${spaceDetail.space.name} — Space Mango`
    return () => {
      document.title = prevTitle
    }
  }, [card, spaceDetail])

  const selfPresence = useMemo<PresenceMember | null>(() => {
    const loadedSpaceId = spaceDetail?.space.id
    if (!loadedSpaceId) return null
    const me =
      spaceDetail.members.find((m) => m.role === spaceDetail.space.role) ?? spaceDetail.members[0]
    return {
      userId: me?.userId || `popout_${loadedSpaceId.slice(0, 6)}`,
      name: me?.name || "Space Member",
      avatarInitials: me?.avatarInitials || (me?.name || "SM").slice(0, 2).toUpperCase(),
    }
  }, [spaceDetail])

  const { broadcastDataChange } = useRealtimeSpace({
    spaceId: spaceDetail?.space.id,
    selfPresence,
    onDataChanged: () => {
      void loadPopoutSpace({ quiet: true })
    },
    onPresenceSync: () => {},
    onViewTogetherMove: () => {},
  })

  useKeyboardShortcuts({
    onQuickJump: () => setCommandPaletteOpen((open) => !open),
    onCycleCardTab: (dir) => {
      if (!card || card.views.length <= 1) return
      const idx = Math.max(
        0,
        card.views.findIndex((v) => v.id === (activeViewId || card.defaultViewId)),
      )
      const next = card.views[(idx + dir + card.views.length) % card.views.length]
      if (next) setActiveViewId(next.id)
    },
    onToggleFocusMode: () => setExpanded((v) => !v),
    onOpenHelp: () => setShortcutHelpOpen((open) => !open),
    onEscape: () => {
      if (directAddOpen && !directAddBusy) {
        setDirectAddOpen(false)
        setDirectAddValues({})
        return true
      }
      if (commandPaletteOpen) {
        setCommandPaletteOpen(false)
        return true
      }
      if (shortcutHelpOpen) {
        setShortcutHelpOpen(false)
        return true
      }
      if (
        typeof document !== "undefined" &&
        document.querySelector('[data-slot="sheet-content"], [role="dialog"][data-state="open"], .v3-slash-menu')
      ) {
        return false
      }
      if (spaceMenuOpen) {
        setSpaceMenuOpen(false)
        return true
      }
      return false
    },
  })

  const activeView = useMemo(() => {
    if (!card || card.views.length === 0) return undefined
    return (
      card.views.find((view) => view.id === activeViewId) ??
      card.views.find((view) => view.id === card.defaultViewId) ??
      card.views[0]
    )
  }, [card, activeViewId])

  const refreshQueriesForEntity = useCallback(
    async (entityId?: string) => {
      const current = spaceDetailRef.current
      if (!current) return
      const doc =
        (current.space.role === "owner" || current.space.role === "editor") &&
        current.hasDraft &&
        current.draftDocument
          ? current.draftDocument
          : current.document
      const queryIds = Object.entries(doc.queries || {})
        .filter(([, qSpec]) => !entityId || qSpec.entityId === entityId)
        .map(([qId]) => qId)

      if (queryIds.length === 0) return
      const results = await Promise.allSettled(queryIds.map((qId) => runQuery(spaceId, qId)))
      const nextQueries: Record<string, QueryResult> = {}
      for (const settled of results) {
        if (settled.status === "fulfilled" && settled.value?.queryId) {
          nextQueries[settled.value.queryId] = settled.value
        }
      }
      if (Object.keys(nextQueries).length > 0) {
        setSpaceDetail((prev) =>
          prev ? { ...prev, queries: { ...prev.queries, ...nextQueries } } : prev,
        )
      }
    },
    [spaceId],
  )

  function handleBackToSpace() {
    if (onBackToSpace) {
      onBackToSpace()
      return
    }
    if (typeof window !== "undefined") {
      const target = spaceId ? `/?login=1&space=${encodeURIComponent(spaceId)}` : "/?login=1"
      window.location.assign(target)
    }
  }

  function handleClosePopout() {
    if (onBackToSpace) {
      onBackToSpace()
      return
    }
    if (typeof window !== "undefined") {
      if (window.opener) {
        window.close()
      }
      handleBackToSpace()
    }
  }

  function handleSwitchCardInPopout(targetCardId: string) {
    setSpaceMenuOpen(false)
    if (targetCardId === cardId || typeof window === "undefined") return
    window.location.assign(
      `/popout/${encodeURIComponent(spaceId)}/${encodeURIComponent(targetCardId)}`,
    )
  }

  function normalizeRecordAttribution(rawRec: SpaceRecord): SpaceRecord {
    const members = spaceDetailRef.current?.members ?? []
    const matched = members.find(
      (m) => m.userId === rawRec.updatedBy || m.userId === rawRec.updatedByName,
    )
    const looksLikeUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(rawRec.updatedByName || "")
    if (matched && (!rawRec.updatedByName || looksLikeUuid)) {
      return { ...rawRec, updatedByName: matched.name }
    }
    return rawRec
  }

  async function handleCreateRecord(entityId: string, values: Record<string, unknown>) {
    const res = await createRecord(spaceId, entityId, values)
    if ((res.status === "saved" || res.status === "committed") && res.record) {
      const saved = normalizeRecordAttribution(res.record)
      setSpaceDetail((prev) => {
        if (!prev) return prev
        const existing = prev.recordsByEntity[entityId] ?? []
        return {
          ...prev,
          recordsByEntity: { ...prev.recordsByEntity, [entityId]: [saved, ...existing] },
          queries: res.queries && Object.keys(res.queries).length > 0 ? res.queries : prev.queries,
        }
      })
      if (!res.queries || Object.keys(res.queries).length === 0) {
        void refreshQueriesForEntity(entityId)
      }
      broadcastDataChange(`record:${entityId}`)
    } else if (res.status === "awaiting_approval" && res.task) {
      const createdTask = res.task
      setSpaceDetail((prev) => (prev ? { ...prev, tasks: [createdTask, ...prev.tasks] } : prev))
      setNotice(res.message || "Needs your okay — saved for review in your Space")
    }
    return { status: res.status, message: res.message }
  }

  async function handleUpdateRecord(
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
  ) {
    const res = await updateRecord(spaceId, entityId, recordId, values)
    if ((res.status === "saved" || res.status === "committed") && res.record) {
      const updated = normalizeRecordAttribution(res.record)
      setSpaceDetail((prev) => {
        if (!prev) return prev
        const existing = prev.recordsByEntity[entityId] ?? []
        return {
          ...prev,
          recordsByEntity: {
            ...prev.recordsByEntity,
            [entityId]: existing.map((item) => (item.id === recordId ? updated : item)),
          },
          queries: res.queries && Object.keys(res.queries).length > 0 ? res.queries : prev.queries,
        }
      })
      setSelectedRecord((prev) => (prev?.id === recordId ? updated : prev))
      if (!res.queries || Object.keys(res.queries).length === 0) {
        void refreshQueriesForEntity(entityId)
      }
      broadcastDataChange(`record:${entityId}`)
    } else if (res.status === "awaiting_approval" && res.task) {
      const createdTask = res.task
      setSpaceDetail((prev) => (prev ? { ...prev, tasks: [createdTask, ...prev.tasks] } : prev))
      setNotice(res.message || "Needs your okay — saved for review in your Space")
    }
    return { status: res.status, message: res.message }
  }

  const handleRunQuery = useCallback(
    async (queryId: string): Promise<QueryResult> => {
      const result = await runQuery(spaceId, queryId)
      setSpaceDetail((prev) =>
        prev
          ? {
              ...prev,
              queries: { ...prev.queries, [queryId]: result },
            }
          : prev,
      )
      return result
    },
    [spaceId],
  )

  async function handleDeleteRecord(entityId: string, recordId: string) {
    const res = await deleteRecord(spaceId, entityId, recordId)
    setSpaceDetail((prev) => {
      if (!prev) return prev
      const existing = prev.recordsByEntity[entityId] ?? []
      return {
        ...prev,
        recordsByEntity: {
          ...prev.recordsByEntity,
          [entityId]: existing.filter((item) => item.id !== recordId),
        },
        queries: res.queries && Object.keys(res.queries).length > 0 ? res.queries : prev.queries,
      }
    })
    setSelectedRecord((prev) => (prev?.id === recordId ? null : prev))
    if (!res.queries || Object.keys(res.queries).length === 0) {
      void refreshQueriesForEntity(entityId)
    }
    broadcastDataChange(`record:${entityId}`)
  }

  async function handleExportCsv(entityId: string) {
    const label = activeDocument?.entities[entityId]?.label ?? "space-data"
    await downloadEntityCsv(spaceId, entityId, label)
  }

  async function handleRunAiTask(taskId: string, input: Record<string, unknown>) {
    const res = await runAiTask(spaceId, taskId, input)
    return res.result
  }

  async function handleToggleReaction(targetCardId: string, emoji: string, cheer = false) {
    try {
      const res = await toggleReaction(spaceId, { cardId: targetCardId, emoji, cheer })
      setSpaceDetail((prev) =>
        prev
          ? {
              ...prev,
              reactionsByCard: { ...prev.reactionsByCard, [targetCardId]: res.summary },
            }
          : prev,
      )
      broadcastDataChange(`reaction:${targetCardId}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save reaction")
    }
  }

  function handleDocSaved(savedDoc: SpaceDocRecord) {
    setSpaceDetail((prev) =>
      prev
        ? {
            ...prev,
            docsById: { ...(prev.docsById ?? {}), [savedDoc.id]: savedDoc },
          }
        : prev,
    )
    broadcastDataChange("doc")
  }

  function handleSelectView(viewId: string, record?: SpaceRecord) {
    if (record) {
      setPreviousViewId(activeView?.id || card?.defaultViewId || "")
      setSelectedRecord(record)
    }
    setActiveViewId(viewId)
  }

  function handleBackFromDetail() {
    const targetView = previousViewId || card?.defaultViewId || card?.views[0]?.id || ""
    if (targetView) setActiveViewId(targetView)
  }

  function handleNavigateCard(targetCardId: string, targetViewId?: string) {
    if (targetCardId === cardId) {
      if (targetViewId) setActiveViewId(targetViewId)
      return
    }
    if (visibleCards.some((item) => item.id === targetCardId)) {
      handleSwitchCardInPopout(targetCardId)
    }
  }

  async function handleRefreshAll() {
    await loadPopoutSpace({ quiet: true })
    await refreshQueriesForEntity()
    setNotice("Card refreshed")
  }

  async function handleDirectAddSubmit(event: FormEvent) {
    event.preventDefault()
    if (!card || !activeDocument || directAddBusy) return
    const entityId = resolveCardPrimaryEntityId(card, activeView, activeDocument)
    if (!entityId) return

    setDirectAddBusy(true)
    try {
      await handleCreateRecord(entityId, directAddValues)
      setDirectAddOpen(false)
      setDirectAddValues({})
      setNotice("Entry added")
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save entry")
    } finally {
      setDirectAddBusy(false)
    }
  }

  const spaceTheme = activeDocument?.theme || spaceDetail?.space.theme || "cream"
  const spaceIconSrc = resolveAppIconSrc(spaceDetail?.space.icon, DEFAULT_SPACE_ICON)
  const primaryEntityId = card ? resolveCardPrimaryEntityId(card, activeView, activeDocument) : null
  const isDocSurface = Boolean(
    card &&
      (activeView?.kind === "doc" ||
        activeView?.docId ||
        (card.kind === "doc" && !(activeView?.blocks && activeView.blocks.length > 0)) ||
        (card.docId && !(activeView?.blocks && activeView.blocks.length > 0))),
  )
  const isCompanionSurface = card?.kind === "companion"
  const isDetailView = activeView?.kind === "detail"
  const hasInlineReactionBar = Boolean(activeView?.blocks?.some((b) => b.type === "reaction-bar"))

  return (
    <div className="v3-desk v3-popout-desk" data-role={currentRole} data-space-theme={spaceTheme}>
      <style>{POPOUT_STYLES}</style>

      {/* Calm Minimal Header — Zero Sidebars */}
      <header className="v3-popout-header">
        <div className="v3-popout-header-left">
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            onClick={handleBackToSpace}
          >
            <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
            <span>Back to Space</span>
          </button>

          <div className="v3-popout-space-wrap">
            <button
              type="button"
              className="v3-popout-pill"
              aria-expanded={spaceMenuOpen}
              aria-haspopup="dialog"
              onClick={() => setSpaceMenuOpen((open) => !open)}
            >
              <img
                src={spaceIconSrc}
                alt=""
                className="v3-space-pill-icon"
                onError={(e) => {
                  if (e.currentTarget.dataset.fallbackApplied === "1") return
                  e.currentTarget.dataset.fallbackApplied = "1"
                  e.currentTarget.src = BRAND_ORBIT_FALLBACK
                }}
              />
              <span className="v3-popout-pill-label">
                {spaceDetail ? spaceDetail.space.name : "Space"}
              </span>
              <ChevronDown size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>

            {spaceMenuOpen && (
              <div className="v3-popout-menu" role="dialog" aria-label="Space switcher">
                <div className="v3-popover-header">
                  <span className="v3-popover-eyebrow">Space Mango</span>
                  <button
                    type="button"
                    className="v3-icon-btn"
                    aria-label="Close Space menu"
                    onClick={() => setSpaceMenuOpen(false)}
                  >
                    <X size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </div>

                {visibleCards.length > 0 && (
                  <>
                    <h2 className="v3-popover-heading">Cards in this Space</h2>
                    <ul className="v3-popout-menu-list">
                      {visibleCards.map((item) => {
                        const active = item.id === cardId
                        return (
                          <li key={item.id}>
                            <button
                              type="button"
                              className={`v3-space-item ${active ? "v3-space-item--active" : ""}`}
                              onClick={() => handleSwitchCardInPopout(item.id)}
                            >
                              <img
                                src={resolveAppIconSrc(item.icon, spaceIconSrc)}
                                alt=""
                                className="v3-space-menu-icon"
                                onError={(e) => {
                                  if (e.currentTarget.dataset.fallbackApplied === "1") return
                                  e.currentTarget.dataset.fallbackApplied = "1"
                                  e.currentTarget.src = BRAND_ORBIT_FALLBACK
                                }}
                              />
                              <span>{item.title}</span>
                              {active && <span className="v3-role-chip">Open</span>}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </>
                )}

                <div className="v3-popover-footer">
                  <button
                    type="button"
                    className="v3-btn v3-btn--soft-xs"
                    onClick={handleBackToSpace}
                  >
                    <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Back to Space</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="v3-popout-header-right">
          <span className="v3-popout-tag">Pop-out Card</span>
          <button
            type="button"
            className="v3-circle-btn"
            aria-label="Refresh Card"
            title="Refresh"
            disabled={loading || refreshing}
            onClick={() => void handleRefreshAll()}
          >
            <RotateCcw size={16} strokeWidth={1.5} className={refreshing ? "v3-spin" : ""} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="v3-circle-btn"
            aria-label={expanded ? "Restore Card width" : "Expand Card width"}
            title={expanded ? "Default width" : "Expand"}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? (
              <Minimize2 size={16} strokeWidth={1.5} aria-hidden="true" />
            ) : (
              <Maximize2 size={16} strokeWidth={1.5} aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            className="v3-circle-btn"
            aria-label="Close Pop-out Card"
            title="Close"
            onClick={handleClosePopout}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>
      </header>

      <main className="v3-popout-main" aria-busy={loading}>
        {(error || notice) && !loading && card && access !== "none" && (
          <div className="v3-banners">
            {error && (
              <div className="v3-banner v3-banner--error" role="alert">
                <AlertCircle size={18} strokeWidth={1.5} aria-hidden="true" />
                <span>{error}</span>
                <div className="v3-banner-actions">
                  <button
                    type="button"
                    className="v3-btn v3-btn--ghost-xs"
                    onClick={() => void handleRefreshAll()}
                  >
                    Try again
                  </button>
                  <button
                    type="button"
                    className="v3-icon-btn"
                    aria-label="Dismiss error"
                    onClick={() => setError("")}
                  >
                    <X size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                </div>
              </div>
            )}
            {notice && (
              <div className="v3-banner v3-banner--notice" role="status" aria-live="polite">
                <span>{notice}</span>
                <button
                  type="button"
                  className="v3-icon-btn"
                  aria-label="Dismiss notice"
                  onClick={() => setNotice("")}
                >
                  <X size={16} strokeWidth={1.5} aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        )}

        {loading ? (
          <section className="v3-skeleton-stage" aria-label="Loading Card">
            <div className="v3-skeleton-status">
              <LoaderCircle className="v3-spin" size={18} strokeWidth={1.5} aria-hidden="true" />
              <span>Opening your Card</span>
            </div>
            <div className="v3-popout-card-shell">
              <div className="v3-skeleton-card" />
            </div>
          </section>
        ) : !spaceDetail || !activeDocument || !card || access === "none" ? (
          <section className="v3-empty-desk" role="status" aria-label="Card unavailable">
            <h1 className="v3-empty-desk-title">This Card isn’t available</h1>
            <p className="v3-empty-desk-copy">
              {error || "It may have been moved, hidden, or removed from this Space"}
            </p>
            <div className="v3-starter-chips">
              <button
                type="button"
                className="v3-btn v3-btn--soft"
                onClick={() => void loadPopoutSpace()}
              >
                Try again
              </button>
              <button
                type="button"
                className="v3-btn v3-btn--primary"
                onClick={handleBackToSpace}
              >
                <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Back to Space</span>
              </button>
            </div>
          </section>
        ) : (
          <article
            className={`v3-card ${expanded ? "v3-popout-card--expanded" : "v3-popout-card-shell"}`}
            aria-label={card.title}
            data-card-surface={card.surface || "default"}
          >
            <header className="v3-card-header">
              <div className="v3-card-title-row">
                <div className="v3-card-heading-group">
                  {isDetailView && (
                    <button
                      type="button"
                      className="v3-btn v3-btn--ghost-xs"
                      onClick={handleBackFromDetail}
                    >
                      <ArrowLeft size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Back</span>
                    </button>
                  )}
                  <img
                    src={resolveAppIconSrc(card.icon, spaceIconSrc)}
                    alt=""
                    className="v3-card-title-icon"
                    onError={(e) => {
                      if (e.currentTarget.dataset.fallbackApplied === "1") return
                      e.currentTarget.dataset.fallbackApplied = "1"
                      e.currentTarget.src = BRAND_ORBIT_FALLBACK
                    }}
                  />
                  <h1 className="v3-card-title">{card.title}</h1>
                  {showDraft && spaceDetail.hasDraft && (
                    <span className="v3-draft-pill">Draft preview</span>
                  )}
                </div>
              </div>

              {(card.views.length > 0 || (canWriteAccess(access) && primaryEntityId && !isDocSurface && !isCompanionSurface)) && (
                <div className="v3-view-tabs" role="tablist" aria-label={`${card.title} views`}>
                  {card.views.map((view) => {
                    const selected = view.id === activeView?.id
                    const showBadge =
                      view.kind !== "doc" &&
                      view.kind !== "log" &&
                      !view.docId &&
                      Boolean(view.entityId)
                    const recordCount =
                      showBadge && view.entityId
                        ? (spaceDetail.recordsByEntity[view.entityId]?.length ?? 0)
                        : 0
                    return (
                      <button
                        key={view.id}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        className={`v3-view-tab ${selected ? "v3-view-tab--active" : ""}`}
                        onClick={() => handleSelectView(view.id)}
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

                  {canWriteAccess(access) && primaryEntityId && !isDocSurface && !isCompanionSurface && (
                    <button
                      type="button"
                      className="v3-btn v3-btn--soft-xs"
                      style={{ marginLeft: "auto" }}
                      onClick={() => setDirectAddOpen(true)}
                    >
                      <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  )}
                </div>
              )}
            </header>

            <div className="v3-card-body">
              {isDocSurface ? (
                <Suspense fallback={<div className="v3-muted-note">Opening document</div>}>
                  <LazyLivingDocCard
                    spaceId={spaceDetail.space.id}
                    docId={activeView?.docId || card.docId || `doc-${card.id}`}
                    initialTitle={activeView?.docId ? `${card.title} — ${activeView.label}` : card.title}
                    initialDoc={
                      spaceDetail.docsById?.[activeView?.docId || card.docId || `doc-${card.id}`] ?? null
                    }
                    access={access}
                    document={activeDocument}
                    recordsByEntity={spaceDetail.recordsByEntity}
                    queries={spaceDetail.queries}
                    reactions={spaceDetail.reactionsByCard[card.id]}
                    selectedRecord={selectedRecord}
                    onSelectRecord={setSelectedRecord}
                    onCreateRecord={handleCreateRecord}
                    onUpdateRecord={handleUpdateRecord}
                    onDeleteRecord={handleDeleteRecord}
                    onOpenDetailView={(detailViewId, record) => handleSelectView(detailViewId, record)}
                    onNavigateCard={handleNavigateCard}
                    onExportCsv={handleExportCsv}
                    onRunAiTask={handleRunAiTask}
                    onToggleReaction={handleToggleReaction}
                    onDocSaved={handleDocSaved}
                  />
                </Suspense>
              ) : isCompanionSurface ? (
                <CompanionCard
                  spaceId={spaceDetail.space.id}
                  companion={activeDocument.companion}
                  onCelebrate={() => setNotice("Celebrated with companion")}
                />
              ) : activeView ? (
                (() => {
                  const resolvedBlocks = migrateLegacyOpenUiView(activeView, activeDocument)
                  return resolvedBlocks.length > 0 ? (
                    resolvedBlocks.map((block) => (
                      <BlockRenderer
                        key={block.id}
                        block={block}
                        cardId={card.id}
                        spaceId={spaceId}
                        readOnly={currentRole === "viewer"}
                        document={activeDocument}
                        access={access}
                        recordsByEntity={spaceDetail.recordsByEntity}
                        queries={spaceDetail.queries}
                        pollsById={pollsById}
                        reactions={spaceDetail.reactionsByCard[card.id]}
                        selectedRecord={selectedRecord}
                        onSelectRecord={setSelectedRecord}
                        onCreateRecord={handleCreateRecord}
                        onUpdateRecord={handleUpdateRecord}
                        onDeleteRecord={handleDeleteRecord}
                        onOpenDetailView={(detailViewId, record) =>
                          handleSelectView(detailViewId, record)
                        }
                        onNavigateCard={handleNavigateCard}
                        onExportCsv={handleExportCsv}
                        onRunAiTask={handleRunAiTask}
                        onRunQuery={handleRunQuery}
                        onToggleReaction={handleToggleReaction}
                        onRecordCreated={() => {
                          if (activeView.id !== card.defaultViewId) {
                            setActiveViewId(card.defaultViewId)
                          }
                          setNotice("Entry saved")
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

            {card.social?.reactionsEnabled !== false && !hasInlineReactionBar && (
              <footer className="v3-card-footer">
                <ReactionBarBlock
                  cardId={card.id}
                  reactions={spaceDetail.reactionsByCard[card.id]}
                  onToggleReaction={handleToggleReaction}
                />
              </footer>
            )}
          </article>
        )}
      </main>

      {/* Quick Direct Add Modal */}
      {directAddOpen && card && activeDocument && primaryEntityId && (
        <div
          className="v3-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="v3-popout-add-title"
        >
          <div className="v3-dialog-window">
            <header className="v3-dialog-header">
              <h2
                id="v3-popout-add-title"
                style={{ fontSize: "1.1rem", fontWeight: 600, margin: 0, color: "var(--sm-ink)" }}
              >
                Add entry to {card.title}
              </h2>
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Close"
                onClick={() => {
                  setDirectAddOpen(false)
                  setDirectAddValues({})
                }}
              >
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </header>
            <form
              onSubmit={(e) => void handleDirectAddSubmit(e)}
              style={{ display: "flex", flexDirection: "column", flex: "1 1 auto", overflow: "hidden" }}
            >
              <div className="v3-dialog-scroll-body">
                {(() => {
                  const entity = activeDocument.entities[primaryEntityId]
                  if (!entity) return <p>No fields available yet</p>
                  return Object.entries(entity.fields).map(([fid, fspec]) => {
                    const fieldType = String(fspec.type)
                    const isNumeric =
                      fieldType === "number" ||
                      fieldType === "currency" ||
                      fieldType === "rating" ||
                      fieldType === "progress"
                    return (
                      <div key={fid} style={{ marginBottom: "16px" }}>
                        <label
                          style={{
                            display: "block",
                            fontSize: "0.85rem",
                            fontWeight: 500,
                            marginBottom: "4px",
                            color: "var(--sm-ink)",
                          }}
                        >
                          {fspec.label}
                        </label>
                        {fspec.options && fspec.options.length > 0 ? (
                          <select
                            className="v3-select"
                            required={Boolean(fspec.required)}
                            value={(directAddValues[fid] as string | undefined) ?? ""}
                            onChange={(e) =>
                              setDirectAddValues((v) => ({ ...v, [fid]: e.target.value }))
                            }
                          >
                            <option value="">Select {fspec.label.toLowerCase()}</option>
                            {fspec.options.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        ) : isNumeric ? (
                          <input
                            type="number"
                            className="v3-input"
                            required={Boolean(fspec.required)}
                            min={fspec.minimum}
                            max={fspec.maximum}
                            step={fspec.step ?? "any"}
                            value={(directAddValues[fid] as number | undefined) ?? ""}
                            onChange={(e) =>
                              setDirectAddValues((v) => ({
                                ...v,
                                [fid]: e.target.value ? Number(e.target.value) : "",
                              }))
                            }
                          />
                        ) : fieldType === "date" ? (
                          <input
                            type="date"
                            className="v3-input"
                            required={Boolean(fspec.required)}
                            value={(directAddValues[fid] as string | undefined) ?? ""}
                            onChange={(e) =>
                              setDirectAddValues((v) => ({ ...v, [fid]: e.target.value }))
                            }
                          />
                        ) : fieldType === "boolean" ? (
                          <input
                            type="checkbox"
                            checked={Boolean(directAddValues[fid])}
                            onChange={(e) =>
                              setDirectAddValues((v) => ({ ...v, [fid]: e.target.checked }))
                            }
                          />
                        ) : (
                          <input
                            type="text"
                            className="v3-input"
                            required={Boolean(fspec.required)}
                            placeholder={fspec.placeholder || `Enter ${fspec.label.toLowerCase()}`}
                            value={(directAddValues[fid] as string | undefined) ?? ""}
                            onChange={(e) =>
                              setDirectAddValues((v) => ({ ...v, [fid]: e.target.value }))
                            }
                          />
                        )}
                      </div>
                    )
                  })
                })()}
              </div>
              <footer className="v3-dialog-footer">
                <button
                  type="button"
                  className="v3-btn v3-btn--soft"
                  disabled={directAddBusy}
                  onClick={() => {
                    setDirectAddOpen(false)
                    setDirectAddValues({})
                  }}
                >
                  Cancel
                </button>
                <button type="submit" className="v3-btn v3-btn--primary" disabled={directAddBusy}>
                  {directAddBusy ? "Saving" : "Save entry"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <LazyCommandPalette
            open={commandPaletteOpen}
            spaces={spaceDetail ? [spaceDetail.space] : []}
            activeSpaceId={spaceDetail?.space.id ?? spaceId}
            visibleCards={visibleCards}
            openCardIds={card ? [card.id] : []}
            homePins={[]}
            canShape={false}
            showChat={false}
            chatExpanded={false}
            onClose={() => setCommandPaletteOpen(false)}
            onSelectSpace={() => {
              if (onBackToSpace) onBackToSpace()
            }}
            onSelectCard={(targetCardId) => {
              if (typeof window !== "undefined") {
                window.location.assign(
                  `/popout/${encodeURIComponent(spaceId)}/${encodeURIComponent(targetCardId)}`,
                )
              }
            }}
            onOpenHomePin={() => {}}
            onOpenShortcuts={() => setShortcutHelpOpen(true)}
          />
        </Suspense>
      )}

      <ShortcutHelpModal
        open={shortcutHelpOpen}
        scopeFilter="popout"
        onClose={() => setShortcutHelpOpen(false)}
      />
    </div>
  )
}

export default PopoutCardPage
