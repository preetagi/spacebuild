import { useState } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { ReactionSummary } from "../../desk/ui-types"
import type { BlockComponentProps, BlockRendererProps } from "../shared/types"

const DEFAULT_REACTION_EMOJIS = ["🎉", "🔥", "🙌", "👏"]

export function ReactionBarBlock({
  block,
  cardId,
  reactions,
  onToggleReaction,
}: {
  block?: SpaceBlockFor<"reaction-bar">
  cardId: string
  reactions?: ReactionSummary
  onToggleReaction: BlockRendererProps["onToggleReaction"]
}) {
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [pulseCheer, setPulseCheer] = useState(false)
  const emojis =
    block?.props.emojis && block.props.emojis.length > 0
      ? block.props.emojis
      : DEFAULT_REACTION_EMOJIS

  async function triggerReaction(emoji: string, cheer = false) {
    if (busyKey) return
    setBusyKey(cheer ? "cheer" : emoji)
    if (cheer) {
      setPulseCheer(true)
      window.setTimeout(() => setPulseCheer(false), 550)
    }
    try {
      await onToggleReaction(cardId, emoji, cheer)
    } finally {
      setBusyKey(null)
    }
  }

  return (
    <div className="v3-reaction-bar" aria-label={block?.props.title ?? "Reactions"}>
      <div className="v3-reaction-emojis">
        {emojis.map((emoji) => {
          const count = reactions?.counts[emoji] ?? 0
          const active = reactions?.viewerEmojis.includes(emoji) ?? false
          return (
            <button
              key={emoji}
              type="button"
              className={`v3-emoji-pill ${active ? "v3-emoji-pill--active" : ""}`}
              aria-pressed={active}
              aria-label={`React with ${emoji}, ${count} so far`}
              disabled={busyKey !== null}
              onClick={() => void triggerReaction(emoji, false)}
            >
              <span aria-hidden="true">{emoji}</span>
              {count > 0 && <span className="v3-emoji-count">{count}</span>}
            </button>
          )
        })}
      </div>

      <button
        type="button"
        className={`v3-cheer-btn ${pulseCheer ? "v3-cheer-btn--pulse" : ""} ${
          reactions?.viewerEmojis.includes("🙌") ? "v3-cheer-btn--active" : ""
        }`}
        aria-pressed={reactions?.viewerEmojis.includes("🙌") ?? false}
        disabled={busyKey !== null}
        onClick={() => void triggerReaction("🙌", true)}
      >
        <span aria-hidden="true">🙌</span>
        <span>Cheer</span>
        {(reactions?.totalCheers ?? 0) > 0 && (
          <span className="v3-cheer-count">{reactions?.totalCheers}</span>
        )}
      </button>
    </div>
  )
}

export default function ReactionBarBlockEntry({
  block,
  cardId,
  reactions,
  onToggleReaction,
}: BlockComponentProps<SpaceBlockFor<"reaction-bar">>) {
  return (
    <ReactionBarBlock
      block={block}
      cardId={cardId}
      reactions={reactions}
      onToggleReaction={onToggleReaction}
    />
  )
}
