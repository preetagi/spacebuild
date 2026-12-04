import { useEffect, useMemo, useRef, useState, type FormEvent } from "react"
import { BarChart2, Keyboard, Layers, MessageSquare, Pin, Plus, Search, Share2, X } from "lucide-react"
import type { SpaceCardDefinition as CardSpec } from "@space-mango/spec"
import type { HomePinItem, SpaceSummary } from "./ui-types"

export type CommandItem = {
  id: string
  category: "Action" | "Space" | "Card" | "Home Pin"
  title: string
  subtitle?: string
  keywords?: string
  onSelect: () => void
}

export type CommandPaletteProps = {
  open: boolean
  spaces: SpaceSummary[]
  activeSpaceId: string
  visibleCards: CardSpec[]
  openCardIds: string[]
  homePins: HomePinItem[]
  canShape: boolean
  canCreatePoll?: boolean
  showChat: boolean
  chatExpanded: boolean
  onClose: () => void
  onSelectSpace: (spaceId: string) => void
  onSelectCard: (cardId: string) => void
  onOpenHomePin: (pin: HomePinItem) => void
  onOpenAddCard?: () => void
  onCreatePoll?: (question: string, options: string[]) => Promise<void>
  onToggleChat?: () => void
  onOpenShare?: () => void
  onOpenShortcuts: () => void
}

function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  if (!q) return 1
  const t = text.toLowerCase()
  const idx = t.indexOf(q)
  if (idx >= 0) return 100 - idx
  let qi = 0
  let score = 0
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) {
      score += 2
      qi++
    }
  }
  return qi === q.length ? score : 0
}

export function CommandPalette({
  open,
  spaces,
  activeSpaceId,
  visibleCards,
  openCardIds,
  homePins,
  canShape,
  canCreatePoll = false,
  showChat,
  chatExpanded,
  onClose,
  onSelectSpace,
  onSelectCard,
  onOpenHomePin,
  onOpenAddCard,
  onCreatePoll,
  onToggleChat,
  onOpenShare,
  onOpenShortcuts,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("")
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [pollMode, setPollMode] = useState(false)
  const [pollQuestion, setPollQuestion] = useState("")
  const [pollOptionsText, setPollOptionsText] = useState("Yes, No")
  const [pollBusy, setPollBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const pollInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!open) return
    const timer = window.setTimeout(() => {
      if (pollMode) pollInputRef.current?.focus()
      else inputRef.current?.focus()
    }, 20)
    return () => window.clearTimeout(timer)
  }, [open, pollMode])

  const allItems = useMemo<CommandItem[]>(() => {
    const items: CommandItem[] = []

    if (canShape && onOpenAddCard) {
      items.push({
        id: "action:add-card",
        category: "Action",
        title: "Add card",
        subtitle: "Create a Note, Tracker, or Checklist Card",
        keywords: "new card create doc tracker checklist",
        onSelect: () => {
          onClose()
          onOpenAddCard()
        },
      })
    }

    if (canCreatePoll && onCreatePoll) {
      items.push({
        id: "action:new-poll",
        category: "Action",
        title: "New poll",
        subtitle: "Start a quick group poll in this Space",
        keywords: "poll vote question decision",
        onSelect: () => {
          setPollMode(true)
        },
      })
    }

    if (showChat && onToggleChat) {
      items.push({
        id: "action:toggle-chat",
        category: "Action",
        title: chatExpanded ? "Hide chat" : "Open chat",
        subtitle: "Toggle Nebula Chat drawer",
        keywords: "nebula chat assistant",
        onSelect: () => {
          onClose()
          onToggleChat()
        },
      })
    }

    if (onOpenShare) {
      items.push({
        id: "action:share",
        category: "Action",
        title: "Share space",
        subtitle: "Open Share links and View together",
        keywords: "share invite link view together",
        onSelect: () => {
          onClose()
          onOpenShare()
        },
      })
    }

    items.push({
      id: "action:shortcuts",
      category: "Action",
      title: "Keyboard shortcuts",
      subtitle: "View all keyboard shortcuts",
      keywords: "help shortcuts keys",
      onSelect: () => {
        onClose()
        onOpenShortcuts()
      },
    })

    for (const card of visibleCards) {
      const isOpen = openCardIds.includes(card.id)
      items.push({
        id: `card:${card.id}`,
        category: "Card",
        title: card.title,
        subtitle: isOpen ? "Open on desk" : "Hidden — click to open",
        keywords: `${card.title} ${card.kind ?? ""}`,
        onSelect: () => {
          onClose()
          onSelectCard(card.id)
        },
      })
    }

    for (const pin of homePins) {
      const pinTitle = pin.cardTitle ?? "Pinned Card"
      const pinSpace = pin.spaceName ?? "Space"
      items.push({
        id: `pin:${pin.id}`,
        category: "Home Pin",
        title: pinTitle,
        subtitle: `Pinned from ${pinSpace}`,
        keywords: `${pinTitle} ${pinSpace} pin`,
        onSelect: () => {
          onClose()
          onOpenHomePin(pin)
        },
      })
    }

    for (const sp of spaces) {
      items.push({
        id: `space:${sp.id}`,
        category: "Space",
        title: sp.name,
        subtitle: sp.id === activeSpaceId ? "Current Space" : "Switch Space",
        keywords: `${sp.name} ${sp.role}`,
        onSelect: () => {
          onClose()
          onSelectSpace(sp.id)
        },
      })
    }

    return items
  }, [
    canShape,
    canCreatePoll,
    onOpenAddCard,
    onCreatePoll,
    showChat,
    onToggleChat,
    chatExpanded,
    onOpenShare,
    onOpenShortcuts,
    visibleCards,
    openCardIds,
    homePins,
    spaces,
    activeSpaceId,
    onClose,
    onSelectCard,
    onOpenHomePin,
    onSelectSpace,
  ])

  const filteredItems = useMemo(() => {
    const trimmed = query.trim()
    if (!trimmed) return allItems
    const actionOnly = trimmed.startsWith(">")
    const q = actionOnly ? trimmed.slice(1).trim() : trimmed
    return allItems
      .filter((item) => (!actionOnly || item.category === "Action"))
      .map((item) => {
        if (!q) return { item, score: 1 }
        const haystack = `${item.title} ${item.subtitle ?? ""} ${item.keywords ?? ""}`
        return { item, score: fuzzyScore(q, haystack) }
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item)
  }, [allItems, query])

  if (!open) return null

  async function handlePollSubmit(e: FormEvent) {
    e.preventDefault()
    if (!onCreatePoll || pollBusy) return
    const q = pollQuestion.trim()
    const opts = pollOptionsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
    if (!q || opts.length < 2) return
    setPollBusy(true)
    try {
      await onCreatePoll(q, opts)
      onClose()
    } finally {
      setPollBusy(false)
    }
  }

  const activeIndex = Math.min(selectedIndex, Math.max(0, filteredItems.length - 1))

  return (
    <div
      className="v3-dialog-backdrop v3-dialog-backdrop--high"
      role="dialog"
      aria-modal="true"
      aria-label={pollMode ? "New Poll" : "Quick Jump"}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="v3-palette-window">
        {pollMode ? (
          <form onSubmit={(e) => void handlePollSubmit(e)} style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <strong style={{ fontSize: "0.95rem", fontWeight: 600, color: "var(--sm-ink)" }}>New Poll</strong>
              <button type="button" className="v3-icon-btn" aria-label="Close" onClick={onClose}>
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </div>
            <input
              ref={pollInputRef}
              type="text"
              className="v3-input"
              placeholder="Ask a question"
              value={pollQuestion}
              onChange={(e) => setPollQuestion(e.target.value)}
              disabled={pollBusy}
              required
            />
            <input
              type="text"
              className="v3-input"
              placeholder="Options (comma-separated, e.g. Yes, No, Maybe)"
              value={pollOptionsText}
              onChange={(e) => setPollOptionsText(e.target.value)}
              disabled={pollBusy}
              required
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
              <button type="button" className="v3-btn v3-btn--soft" disabled={pollBusy} onClick={() => setPollMode(false)}>
                Back
              </button>
              <button
                type="submit"
                className="v3-btn v3-btn--primary"
                disabled={pollBusy || !pollQuestion.trim() || pollOptionsText.split(",").map((s) => s.trim()).filter(Boolean).length < 2}
              >
                {pollBusy ? "Creating" : "Create Poll"}
              </button>
            </div>
          </form>
        ) : (
          <>
            <div className="v3-palette-input-row">
          <Search size={16} strokeWidth={1.5} className="v3-palette-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            className="v3-palette-input"
            placeholder="Jump to a Space, Card, Pin, or type > for actions"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setSelectedIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") {
                e.preventDefault()
                setSelectedIndex((idx) =>
                  filteredItems.length === 0 ? 0 : (idx + 1) % filteredItems.length,
                )
              } else if (e.key === "ArrowUp") {
                e.preventDefault()
                setSelectedIndex((idx) =>
                  filteredItems.length === 0
                    ? 0
                    : (idx - 1 + filteredItems.length) % filteredItems.length,
                )
              } else if (e.key === "Enter" && filteredItems[activeIndex]) {
                e.preventDefault()
                filteredItems[activeIndex].onSelect()
              }
            }}
          />
          <button
            type="button"
            className="v3-icon-btn"
            aria-label="Close Quick Jump"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <ul className="v3-palette-list" role="listbox" aria-label="Quick Jump results">
          {filteredItems.length === 0 ? (
            <li className="v3-palette-empty">No matching Spaces, Cards, or actions</li>
          ) : (
            filteredItems.map((item, idx) => {
              const selected = idx === activeIndex
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={selected}
                    className={`v3-palette-item ${selected ? "v3-palette-item--active" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onClick={item.onSelect}
                  >
                    <span className="v3-palette-item-icon" aria-hidden="true">
                      {item.category === "Action" ? (
                        item.id === "action:add-card" ? (
                          <Plus size={16} strokeWidth={1.5} />
                        ) : item.id === "action:new-poll" ? (
                          <BarChart2 size={16} strokeWidth={1.5} />
                        ) : item.id === "action:toggle-chat" ? (
                          <MessageSquare size={16} strokeWidth={1.5} />
                        ) : item.id === "action:share" ? (
                          <Share2 size={16} strokeWidth={1.5} />
                        ) : (
                          <Keyboard size={16} strokeWidth={1.5} />
                        )
                      ) : item.category === "Home Pin" ? (
                        <Pin size={16} strokeWidth={1.5} />
                      ) : (
                        <Layers size={16} strokeWidth={1.5} />
                      )}
                    </span>
                    <span className="v3-palette-item-copy">
                      <span className="v3-palette-item-title">{item.title}</span>
                      {item.subtitle && (
                        <span className="v3-palette-item-sub">{item.subtitle}</span>
                      )}
                    </span>
                    <span className="v3-palette-item-badge">{item.category}</span>
                  </button>
                </li>
              )
            })
          )}
        </ul>
          </>
        )}
      </div>
    </div>
  )
}
