import { useState } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function ButtonRowBlock({
  block,
  effectiveReadOnly,
  onNavigateCard,
  onRunAiTask,
}: BlockComponentProps<SpaceBlockFor<"button-row">>) {
  const [busyIndex, setBusyIndex] = useState<number | null>(null)
  const buttons = block.props.buttons ?? []

  if (buttons.length === 0 && block.props.label) {
    return (
      <div className="v3-button-row" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        <button
          type="button"
          className="v3-btn v3-btn-primary"
          disabled={effectiveReadOnly || busyIndex !== null}
          onClick={async () => {
            if (!block.props.aiTaskId) return
            setBusyIndex(0)
            try {
              await onRunAiTask(block.props.aiTaskId, {})
            } finally {
              setBusyIndex(null)
            }
          }}
        >
          {block.props.label}
        </button>
      </div>
    )
  }

  return (
    <div className="v3-button-row" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
      {buttons.map((btn, idx) => (
        <button
          key={`${btn.label}-${idx}`}
          type="button"
          className={
            btn.variant === "primary"
              ? "v3-btn v3-btn-primary"
              : "v3-btn v3-btn-soft"
          }
          disabled={busyIndex !== null || (!btn.targetCardId && effectiveReadOnly)}
          onClick={async () => {
            if (btn.targetCardId) {
              onNavigateCard(btn.targetCardId, btn.targetViewId)
              return
            }
            const taskId = btn.actionId || block.props.aiTaskId
            if (!taskId) return
            setBusyIndex(idx)
            try {
              await onRunAiTask(taskId, {})
            } finally {
              setBusyIndex(null)
            }
          }}
        >
          {btn.label}
        </button>
      ))}
    </div>
  )
}
