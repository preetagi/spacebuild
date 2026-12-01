import { useEffect, useRef } from "react"
import {
  isReservedBrowserOrEditorShortcut,
  isTextInputOrIframeTarget,
} from "./shortcuts"

export type KeyboardShortcutHandlers = {
  onQuickJump: () => void
  onToggleChat?: () => void
  onAddCard?: () => void
  onJumpToCardIndex?: (indexZeroBased: number) => void
  onCycleCardTab?: (direction: -1 | 1) => void
  onToggleMinimizeActiveCard?: () => void
  onToggleFocusMode?: () => void
  onOpenShare?: () => void
  onOpenHelp: () => void
  onEscape: () => boolean
}

export function useKeyboardShortcuts(handlers: KeyboardShortcutHandlers) {
  const handlersRef = useRef(handlers)

  useEffect(() => {
    handlersRef.current = handlers
  }, [handlers])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return
      const h = handlersRef.current

      if (event.key === "Escape") {
        if (h.onEscape()) {
          event.preventDefault()
        }
        return
      }

      if (isReservedBrowserOrEditorShortcut(event)) {
        return
      }

      const hasMod = (event.metaKey || event.ctrlKey) && !event.altKey
      const keyLower = event.key.toLowerCase()
      const insideInputOrIframe = isTextInputOrIframeTarget(event.target)

      // Non-modifier "?" opens keyboard shortcuts only outside inputs, Tiptap, and Tier-B iframes
      if (!hasMod && !event.metaKey && !event.ctrlKey && !event.altKey) {
        if (event.key === "?" && !insideInputOrIframe) {
          event.preventDefault()
          h.onOpenHelp()
        }
        return
      }

      if (!hasMod) return

      if (keyLower === "k" && !event.shiftKey) {
        event.preventDefault()
        h.onQuickJump()
        return
      }

      if (keyLower === "j" && !event.shiftKey && h.onToggleChat) {
        event.preventDefault()
        h.onToggleChat()
        return
      }

      if (keyLower === "/" && !event.shiftKey) {
        event.preventDefault()
        h.onOpenHelp()
        return
      }

      if (event.shiftKey && keyLower === "n" && h.onAddCard) {
        event.preventDefault()
        h.onAddCard()
        return
      }

      if (event.shiftKey && keyLower === "m" && h.onToggleMinimizeActiveCard) {
        event.preventDefault()
        h.onToggleMinimizeActiveCard()
        return
      }

      if (event.shiftKey && keyLower === "f" && h.onToggleFocusMode) {
        event.preventDefault()
        h.onToggleFocusMode()
        return
      }

      if (event.shiftKey && keyLower === "s" && h.onOpenShare) {
        event.preventDefault()
        h.onOpenShare()
        return
      }

      if (!event.shiftKey && event.key === "[" && h.onCycleCardTab) {
        event.preventDefault()
        h.onCycleCardTab(-1)
        return
      }

      if (!event.shiftKey && event.key === "]" && h.onCycleCardTab) {
        event.preventDefault()
        h.onCycleCardTab(1)
        return
      }

      if (!event.shiftKey && /^[1-9]$/.test(event.key) && h.onJumpToCardIndex) {
        event.preventDefault()
        h.onJumpToCardIndex(Number(event.key) - 1)
      }
    }

    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])
}
