import { X } from "lucide-react"
import { DESK_SHORTCUTS, formatShortcutKeys, isMacPlatform } from "./shortcuts"

export type ShortcutHelpModalProps = {
  open: boolean
  scopeFilter?: "all" | "popout"
  onClose: () => void
}

export function ShortcutHelpModal({
  open,
  scopeFilter = "all",
  onClose,
}: ShortcutHelpModalProps) {
  if (!open) return null

  const mac = isMacPlatform()
  const items =
    scopeFilter === "popout"
      ? DESK_SHORTCUTS.filter((s) => s.scope === "global" || s.scope === "popout")
      : DESK_SHORTCUTS

  return (
    <div
      className="v3-dialog-backdrop v3-dialog-backdrop--high"
      role="dialog"
      aria-modal="true"
      aria-labelledby="v3-shortcut-help-title"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="v3-dialog-window v3-shortcut-modal">
        <header className="v3-dialog-header">
          <h2 id="v3-shortcut-help-title" className="v3-shortcut-modal-title">
            Keyboard shortcuts
          </h2>
          <button
            type="button"
            className="v3-icon-btn"
            aria-label="Close keyboard shortcuts"
            onClick={onClose}
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </header>
        <div className="v3-dialog-scroll-body">
          <ul className="v3-shortcut-list">
            {items.map((item) => {
              const tokens = formatShortcutKeys(item.keys, mac)
              return (
                <li key={item.id} className="v3-shortcut-row">
                  <div className="v3-shortcut-copy">
                    <span className="v3-shortcut-label">{item.label}</span>
                    <span className="v3-shortcut-desc">{item.description}</span>
                  </div>
                  <div className="v3-shortcut-keys" aria-label={tokens.join(" + ")}>
                    {tokens.map((tok, i) => (
                      <kbd key={`${item.id}-${i}`} className="v3-kbd">
                        {tok}
                      </kbd>
                    ))}
                    {item.altKey && (
                      <>
                        <span className="v3-shortcut-or">or</span>
                        <kbd className="v3-kbd">{item.altKey}</kbd>
                      </>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </div>
    </div>
  )
}
