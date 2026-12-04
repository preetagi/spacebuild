import { useState, type FormEvent } from "react"
import { Archive, BookOpen, ChevronDown, Code2, Eye, EyeOff, History, Pencil, Plug, Plus, RotateCcw, SlidersHorizontal, Upload, X } from "lucide-react"
import type { SpaceThemeId } from "@space-mango/spec"
import { canShapeRole, resolveAppIconSrc, roleLabel } from "./desk-helpers"
import { PythonFeatureDrawer } from "./PythonFeatureDrawer"
import type { SpaceMenuProps } from "./SpaceMenu"
import { spaceActionBridge } from "./useSpaceActions"

const THEME_SWATCHES: Array<{ id: SpaceThemeId; label: string; color: string }> = [
  { id: "cream", label: "Cream", color: "#faf7f2" },
  { id: "linen", label: "Linen", color: "#f3ece1" },
  { id: "mango", label: "Mango", color: "#fde8c4" },
  { id: "forest", label: "Forest", color: "#e3efe8" },
  { id: "midnight", label: "Midnight", color: "#152035" },
]

export default function SpaceMenuPanel({
  spaceDetail,
  spaces,
  visibleCards,
  currentRole,
  showNebula,
  isShareView,
  resolvedThemeKey,
  layoutMode,
  onChangeLayoutMode,
  newSpaceOpen,
  newSpacePrompt,
  newSpaceBusy,
  rollbackBusyId,
  themeBusy,
  memoryPrinciples,
  memoryForgetBusyId,
  connectors,
  actorId,
  availableActors,
  onCloseMenu,
  onToggleNewSpace,
  onNewSpacePromptChange,
  onCreateSpace,
  onSelectSpace,
  onOpenAddCard,
  onToggleCardOpen,
  onRollback,
  onSelectTheme,
  onForgetPrinciple,
  onOpenShortcuts,
  onOpenNebulaControls,
  onActorChange,
  onSignOut,
}: SpaceMenuProps) {
  const [cardsExpanded, setCardsExpanded] = useState(false)
  const [settingsExpanded, setSettingsExpanded] = useState(false)
  const [historyExpanded, setHistoryExpanded] = useState(false)
  const [toolsExpanded, setToolsExpanded] = useState(false)
  const [pythonStudioOpen, setPythonStudioOpen] = useState(false)
  const [renameSpaceOpen, setRenameSpaceOpen] = useState(false)
  const [renameSpaceValue, setRenameSpaceValue] = useState("")
  const [renameSpaceBusy, setRenameSpaceBusy] = useState(false)
  const [archiveConfirmOpen, setArchiveConfirmOpen] = useState(false)
  const [archiveBusy, setArchiveBusy] = useState(false)
  const [csvImportOpen, setCsvImportOpen] = useState(false)
  const [csvEntityId, setCsvEntityId] = useState("")
  const [csvBusy, setCsvBusy] = useState(false)
  const [csvStatus, setCsvStatus] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const [searchQuery, setSearchQuery] = useState("")
  const activeEntities = Object.entries(
    (spaceDetail?.draftDocument ?? spaceDetail?.document)?.entities ?? {},
  )
  const resolvedCsvEntityId =
    csvEntityId && activeEntities.some(([eid]) => eid === csvEntityId)
      ? csvEntityId
      : (activeEntities[0]?.[0] ?? "")

  async function handleRenameSpaceSubmit(e: FormEvent) {
    e.preventDefault()
    const trimmed = renameSpaceValue.trim()
    if (!trimmed || renameSpaceBusy || !spaceActionBridge.renameSpace) return
    setRenameSpaceBusy(true)
    try {
      await spaceActionBridge.renameSpace(trimmed)
      setRenameSpaceOpen(false)
    } finally {
      setRenameSpaceBusy(false)
    }
  }

  async function handleConfirmArchive() {
    if (archiveBusy || !spaceActionBridge.archiveSpace) return
    setArchiveBusy(true)
    try {
      await spaceActionBridge.archiveSpace()
      setArchiveConfirmOpen(false)
    } finally {
      setArchiveBusy(false)
    }
  }

  async function handleCsvFileSelected(file: File | null) {
    if (!file || !resolvedCsvEntityId || !spaceActionBridge.importCsv) return
    setCsvBusy(true)
    setCsvStatus(null)
    try {
      const text = await file.text()
      const res = await spaceActionBridge.importCsv(resolvedCsvEntityId, text)
      setCsvStatus({
        kind: "ok",
        text: res.capped
          ? `Imported ${res.importedCount} rows (capped at 500)`
          : `Imported ${res.importedCount} row${res.importedCount === 1 ? "" : "s"}`,
      })
    } catch (err) {
      setCsvStatus({
        kind: "error",
        text: err instanceof Error ? err.message : "Could not import CSV",
      })
    } finally {
      setCsvBusy(false)
    }
  }
  const filteredSpaces = searchQuery.trim()
    ? spaces.filter((sp) => sp.name.toLowerCase().includes(searchQuery.trim().toLowerCase()))
    : spaces

  return (
    <div className="v3-popover v3-popover--left" role="dialog" aria-label="Space menu">
      <div className="v3-popover-header">
        <span className="v3-popover-eyebrow">Space Mango</span>
        <button
          type="button"
          className="v3-icon-btn"
          aria-label="Close Space menu"
          onClick={onCloseMenu}
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>

      <div className="v3-popover-section v3-space-search-section">
        <div className="v3-space-search-row">
          <label className="v3-space-search-pill">
            <span className="v3-sr-only">Search spaces</span>
            <input
              type="search"
              className="v3-space-search-input"
              placeholder="Search spaces"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
          </label>
          {showNebula && (
            <button
              type="button"
              className="v3-space-add-circle"
              aria-label="New Space"
              title="New Space"
              onClick={onToggleNewSpace}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
            </button>
          )}
        </div>

        {newSpaceOpen && (
          <form
            className="v3-new-space-form"
            onSubmit={(e) => {
              e.preventDefault()
              void onCreateSpace(newSpacePrompt)
            }}
          >
            <label className="v3-sr-only" htmlFor="v3-new-space-input">
              Describe your new Space
            </label>
            <input
              id="v3-new-space-input"
              type="text"
              className="v3-input"
              placeholder="Start with what you want"
              value={newSpacePrompt}
              onChange={(e) => onNewSpacePromptChange(e.target.value)}
              disabled={newSpaceBusy}
            />
            <button
              type="submit"
              className="v3-btn v3-btn--primary"
              disabled={newSpaceBusy || !newSpacePrompt.trim()}
            >
              {newSpaceBusy ? "Creating" : "Create"}
            </button>
          </form>
        )}

        <ul className="v3-space-list v3-space-list--clean">
          {filteredSpaces.length === 0 ? (
            <li className="v3-muted-note">
              {spaces.length === 0 ? "No Spaces yet" : "No matching Spaces"}
            </li>
          ) : (
            filteredSpaces.map((sp) => {
              const active = sp.id === spaceDetail?.space.id
              const hasCards = active && spaceDetail && (visibleCards.length > 0 || canShapeRole(currentRole))
              return (
                <li key={sp.id} className="v3-space-group">
                  <div className={`v3-space-row-clean ${active ? "v3-space-row-clean--active" : ""}`}>
                    <button
                      type="button"
                      className="v3-space-row-main"
                      onClick={() => void onSelectSpace(sp.id)}
                    >
                      <img
                        src={resolveAppIconSrc(sp.icon)}
                        alt=""
                        className="v3-space-menu-icon"
                        onError={(e) => {
                          e.currentTarget.src = "/brand/space-mango-orbit.png"
                        }}
                      />
                      <span className="v3-space-row-name">{sp.name}</span>
                    </button>
                    {hasCards ? (
                      <button
                        type="button"
                        className="v3-space-accordion-btn"
                        aria-expanded={cardsExpanded}
                        aria-label={`${cardsExpanded ? "Collapse" : "Expand"} cards in ${sp.name}`}
                        onClick={() => setCardsExpanded((prev) => !prev)}
                      >
                        <span className="v3-space-row-meta" style={{ fontVariantNumeric: "tabular-nums" }}>
                          {visibleCards.length}
                        </span>
                        <ChevronDown
                          size={16}
                          strokeWidth={1.5}
                          aria-hidden="true"
                          className={`v3-chevron ${cardsExpanded ? "" : "v3-chevron--closed"}`}
                        />
                      </button>
                    ) : (
                      <span className="v3-space-row-meta">{roleLabel(sp.role)}</span>
                    )}
                  </div>

                  {hasCards && cardsExpanded && (
                    <div className="v3-space-accordion-body">
                      <ul className="v3-card-toggle-list v3-card-toggle-list--clean">
                        {visibleCards.map((card) => {
                          const isOpen = spaceDetail.desk.openCardIds.includes(card.id)
                          return (
                            <li key={card.id} className="v3-card-toggle-row v3-card-toggle-row--clean">
                              <span className="v3-card-toggle-title">{card.title}</span>
                              <button
                                type="button"
                                className={`v3-quiet-toggle ${isOpen ? "v3-quiet-toggle--open" : ""}`}
                                aria-pressed={isOpen}
                                onClick={() => onToggleCardOpen(card.id)}
                              >
                                {isOpen ? (
                                  <>
                                    <Eye size={16} strokeWidth={1.5} aria-hidden="true" />
                                    <span>Open</span>
                                  </>
                                ) : (
                                  <>
                                    <EyeOff size={16} strokeWidth={1.5} aria-hidden="true" />
                                    <span>Hidden</span>
                                  </>
                                )}
                              </button>
                            </li>
                          )
                        })}
                      </ul>
                      {canShapeRole(currentRole) && (
                        <button
                          type="button"
                          className="v3-quiet-add-card"
                          onClick={onOpenAddCard}
                        >
                          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                          <span>Add Card</span>
                        </button>
                      )}
                    </div>
                  )}
                </li>
              )
            })
          )}
        </ul>
      </div>

      <div className="v3-popover-section v3-settings-accordion">
        <button
          type="button"
          className="v3-nested-collapse-btn"
          aria-expanded={settingsExpanded}
          onClick={() => setSettingsExpanded((prev) => !prev)}
        >
          <ChevronDown
            size={16}
            strokeWidth={1.5}
            aria-hidden="true"
            className={`v3-chevron ${settingsExpanded ? "" : "v3-chevron--closed"}`}
          />
          <span>Space Settings</span>
        </button>

        {settingsExpanded && (
          <div className="v3-settings-accordion-body">
            <div className="v3-settings-block">
              <h2 className="v3-popover-heading">Workspace Layout</h2>
              <div className="v3-layout-mode-switch v3-layout-mode-switch--menu" role="group" aria-label="Workspace layout mode">
                <button
                  type="button"
                  className={`v3-layout-mode-btn ${layoutMode === "sidebar" ? "v3-layout-mode-btn--active" : ""}`}
                  aria-pressed={layoutMode === "sidebar"}
                  onClick={() => onChangeLayoutMode("sidebar")}
                >
                  Sidebar
                </button>
                <button
                  type="button"
                  className={`v3-layout-mode-btn ${layoutMode === "canvas" ? "v3-layout-mode-btn--active" : ""}`}
                  aria-pressed={layoutMode === "canvas"}
                  onClick={() => onChangeLayoutMode("canvas")}
                >
                  Infinite Canvas
                </button>
              </div>
            </div>

            {spaceDetail && canShapeRole(currentRole) && !isShareView && (
              <div className="v3-settings-block">
                <h2 className="v3-popover-heading">Space Actions</h2>
                {!renameSpaceOpen ? (
                  <button
                    type="button"
                    className="v3-nested-collapse-btn"
                    onClick={() => {
                      setRenameSpaceValue(spaceDetail.space.name)
                      setRenameSpaceOpen(true)
                    }}
                  >
                    <Pencil size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Rename Space</span>
                  </button>
                ) : (
                  <form className="v3-new-space-form" onSubmit={(e) => void handleRenameSpaceSubmit(e)}>
                    <label className="v3-sr-only" htmlFor="v3-rename-space-input">
                      Space name
                    </label>
                    <input
                      id="v3-rename-space-input"
                      type="text"
                      className="v3-input"
                      value={renameSpaceValue}
                      onChange={(e) => setRenameSpaceValue(e.target.value)}
                      disabled={renameSpaceBusy}
                      maxLength={120}
                    />
                    <button
                      type="submit"
                      className="v3-btn v3-btn--primary"
                      disabled={renameSpaceBusy || !renameSpaceValue.trim()}
                    >
                      {renameSpaceBusy ? "Saving" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="v3-btn v3-btn--ghost-xs"
                      onClick={() => setRenameSpaceOpen(false)}
                      disabled={renameSpaceBusy}
                    >
                      Cancel
                    </button>
                  </form>
                )}

                {activeEntities.length > 0 && (
                  <div style={{ marginTop: "8px" }}>
                    <button
                      type="button"
                      className="v3-nested-collapse-btn"
                      aria-expanded={csvImportOpen}
                      onClick={() => {
                        setCsvImportOpen((prev) => !prev)
                        setCsvStatus(null)
                      }}
                    >
                      <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Import CSV</span>
                    </button>
                    {csvImportOpen && (
                      <div style={{ display: "flex", flexDirection: "column", gap: "8px", marginTop: "8px" }}>
                        {activeEntities.length > 1 && (
                          <select
                            className="v3-input"
                            aria-label="Target entity for CSV import"
                            value={resolvedCsvEntityId}
                            onChange={(e) => setCsvEntityId(e.target.value)}
                            disabled={csvBusy}
                          >
                            {activeEntities.map(([eid, espec]) => (
                              <option key={eid} value={eid}>
                                {espec.label || eid}
                              </option>
                            ))}
                          </select>
                        )}
                        <input
                          type="file"
                          accept=".csv,text/csv"
                          aria-label="Choose CSV file to import"
                          disabled={csvBusy}
                          onChange={(e) => {
                            const file = e.target.files?.[0] ?? null
                            void handleCsvFileSelected(file)
                            e.currentTarget.value = ""
                          }}
                        />
                        {csvStatus && (
                          <span
                            role={csvStatus.kind === "error" ? "alert" : "status"}
                            style={{
                              fontSize: "0.78rem",
                              color: csvStatus.kind === "error" ? "var(--v3-danger, #B42318)" : "inherit",
                            }}
                          >
                            {csvStatus.text}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                <div style={{ marginTop: "8px" }}>
                  {!archiveConfirmOpen ? (
                    <button
                      type="button"
                      className="v3-nested-collapse-btn"
                      onClick={() => setArchiveConfirmOpen(true)}
                    >
                      <Archive size={16} strokeWidth={1.5} aria-hidden="true" />
                      <span>Archive Space</span>
                    </button>
                  ) : (
                    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px", marginTop: "4px" }}>
                      <span style={{ fontSize: "0.78rem" }}>Archive "{spaceDetail.space.name}"?</span>
                      <button
                        type="button"
                        className="v3-btn v3-btn--primary"
                        disabled={archiveBusy}
                        onClick={() => void handleConfirmArchive()}
                      >
                        {archiveBusy ? "Archiving" : "Confirm archive"}
                      </button>
                      <button
                        type="button"
                        className="v3-btn v3-btn--ghost-xs"
                        disabled={archiveBusy}
                        onClick={() => setArchiveConfirmOpen(false)}
                      >
                        Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {spaceDetail && canShapeRole(currentRole) && !isShareView && (
              <div className="v3-settings-block">
                <h2 className="v3-popover-heading">Space Theme</h2>
                <div className="v3-theme-swatches" role="group" aria-label="Space theme">
                  {THEME_SWATCHES.map((t) => {
                    const active = resolvedThemeKey === t.id
                    return (
                      <button
                        key={t.id}
                        type="button"
                        className={`v3-theme-chip ${active ? "v3-theme-chip--active" : ""}`}
                        aria-pressed={active}
                        disabled={themeBusy}
                        onClick={() => void onSelectTheme(t.id)}
                      >
                        <span
                          className="v3-theme-dot"
                          style={{ background: t.color }}
                          aria-hidden="true"
                        />
                        <span>{t.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>
            )}

            {canShapeRole(currentRole) && spaceDetail && spaceDetail.revisions.length > 0 && (
              <div className="v3-settings-block">
                <button
                  type="button"
                  className="v3-nested-collapse-btn"
                  aria-expanded={historyExpanded}
                  onClick={() => setHistoryExpanded((prev) => !prev)}
                >
                  <History size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Version History</span>
                  <span className="v3-nested-count-pill" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {spaceDetail.revisions.length}
                  </span>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    className={`v3-chevron ${historyExpanded ? "" : "v3-chevron--closed"}`}
                  />
                </button>
                {historyExpanded && (
                  <ul className="v3-revision-list">
                    {spaceDetail.revisions.slice(0, 5).map((rev) => (
                      <li key={rev.id} className="v3-revision-row">
                        <div>
                          <span className="v3-revision-title" style={{ fontVariantNumeric: "tabular-nums" }}>
                            Version {rev.revisionNumber} · {rev.status}
                          </span>
                          {rev.summary && <span className="v3-revision-sub">{rev.summary}</span>}
                        </div>
                        {rev.status !== "draft" && (
                          <button
                            type="button"
                            className="v3-btn v3-btn--ghost-xs"
                            disabled={rollbackBusyId === rev.id}
                            onClick={() => void onRollback(rev.id)}
                          >
                            <RotateCcw size={16} strokeWidth={1.5} aria-hidden="true" />
                            <span>{rollbackBusyId === rev.id ? "Restoring" : "Restore"}</span>
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {showNebula && !isShareView && memoryPrinciples.length > 0 && (
              <div className="v3-settings-block">
                <h2 className="v3-popover-heading">
                  <BookOpen size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>What Nebula remembers</span>
                </h2>
                <ul className="v3-member-list">
                  {memoryPrinciples.slice(0, 6).map((principle) => (
                    <li key={principle.id} className="v3-member-row">
                      <div className="v3-member-meta">
                        <span className="v3-member-name">
                          {principle.subject} · {principle.relation}
                        </span>
                        <span className="v3-member-email">{principle.object}</span>
                      </div>
                      <button
                        type="button"
                        className="v3-btn v3-btn--ghost-xs"
                        disabled={memoryForgetBusyId === principle.id}
                        onClick={() => void onForgetPrinciple(principle.id)}
                      >
                        Forget
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {showNebula && !isShareView && connectors.length > 0 && (
              <div className="v3-settings-block">
                <button
                  type="button"
                  className="v3-nested-collapse-btn"
                  aria-expanded={toolsExpanded}
                  onClick={() => setToolsExpanded((prev) => !prev)}
                >
                  <Plug size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Connected Tools</span>
                  <span className="v3-nested-count-pill" style={{ fontVariantNumeric: "tabular-nums" }}>
                    {connectors.length}
                  </span>
                  <ChevronDown
                    size={16}
                    strokeWidth={1.5}
                    aria-hidden="true"
                    className={`v3-chevron ${toolsExpanded ? "" : "v3-chevron--closed"}`}
                  />
                </button>
                {toolsExpanded && (
                  <ul className="v3-connector-list">
                    {connectors.map((connector) => (
                      <li
                        key={connector.id}
                        className="v3-connector-row"
                        title={connector.statusMessage}
                      >
                        <span className="v3-member-name">{connector.name}</span>
                        <span className="v3-role-chip">
                          {connector.connected
                            ? "Connected"
                            : connector.configured
                              ? "Ready"
                              : "Needs setup"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {showNebula && !isShareView && onOpenNebulaControls && (
              <div className="v3-settings-block">
                <button
                  type="button"
                  className="v3-nested-collapse-btn"
                  onClick={() => {
                    onCloseMenu()
                    onOpenNebulaControls("routines")
                  }}
                >
                  <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Agent Settings</span>
                </button>
              </div>
            )}

            {canShapeRole(currentRole) && !isShareView && spaceDetail?.space.id && (
              <div className="v3-settings-block">
                <button
                  type="button"
                  className="v3-nested-collapse-btn"
                  onClick={() => setPythonStudioOpen(true)}
                >
                  <Code2 size={16} strokeWidth={1.5} aria-hidden="true" />
                  <span>Python Feature Studio</span>
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {availableActors && availableActors.length > 0 && onActorChange && (
        <div className="v3-popover-section">
          <h2 className="v3-popover-heading">Preview as</h2>
          <div className="v3-actor-pills">
            {availableActors.map((actor) => {
              const selected = actor.id === actorId
              return (
                <button
                  key={actor.id}
                  type="button"
                  className={`v3-toggle-pill ${selected ? "v3-toggle-pill--open" : ""}`}
                  aria-pressed={selected}
                  onClick={() => {
                    onActorChange(actor.id)
                    onCloseMenu()
                  }}
                >
                  {actor.label}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {(onOpenShortcuts || onSignOut) && (
        <div className="v3-popover-footer">
          {onOpenShortcuts && (
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs"
              onClick={onOpenShortcuts}
            >
              Shortcuts (?)
            </button>
          )}
          {onSignOut && (
            <button
              type="button"
              className="v3-btn v3-btn--ghost-xs"
              onClick={() => void onSignOut()}
            >
              Sign out
            </button>
          )}
        </div>
      )}
      {canShapeRole(currentRole) && !isShareView && spaceDetail?.space.id && (
        <PythonFeatureDrawer
          open={pythonStudioOpen}
          onClose={() => setPythonStudioOpen(false)}
          spaceId={spaceDetail.space.id}
          role={currentRole}
          actorId={actorId}
        />
      )}
    </div>
  )
}
