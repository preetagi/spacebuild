import { useState } from "react"
import { LoaderCircle } from "lucide-react"
import type { SpaceActionDefinition, SpaceBlockFor } from "@space-mango/spec"
import { executeDeterministicAction } from "../../desk/actionRunner"
import type { SpaceRecord } from "../../desk/ui-types"
import type { BlockComponentProps } from "../shared/types"

type ButtonRowItem = NonNullable<SpaceBlockFor<"button-row">["props"]["buttons"]>[number]

function resolveLatestRecord(records: SpaceRecord[] | undefined): SpaceRecord | null {
  if (!records || records.length === 0) return null
  const active = records.filter((r) => !r.archived)
  const pool = active.length > 0 ? active : records
  let latest = pool[0]
  let latestTs = Date.parse(latest.updatedAt || "")
  for (let i = 1; i < pool.length; i += 1) {
    const ts = Date.parse(pool[i].updatedAt || "")
    if (Number.isFinite(ts) && (!Number.isFinite(latestTs) || ts > latestTs)) {
      latest = pool[i]
      latestTs = ts
    }
  }
  return latest
}

function resolveButtonCurrentRecord(
  btn: ButtonRowItem,
  action: SpaceActionDefinition,
  selectedRecord: SpaceRecord | null,
  recordsByEntity: Record<string, SpaceRecord[]>,
): SpaceRecord | null {
  if (btn.recordId) {
    const searchPool = action.entityId
      ? recordsByEntity[action.entityId] ?? []
      : Object.values(recordsByEntity).flat()
    const exact = searchPool.find((r) => r.id === btn.recordId)
    if (exact) return exact
  }
  if (selectedRecord && (!action.entityId || selectedRecord.entityId === action.entityId)) {
    return selectedRecord
  }
  if (action.entityId) {
    return resolveLatestRecord(recordsByEntity[action.entityId])
  }
  return selectedRecord ?? null
}

function isPureNavigationAction(action?: SpaceActionDefinition): boolean {
  if (!action?.steps || action.steps.length === 0) return false
  return action.steps.every((step) => step.kind === "navigate_card")
}

export default function ButtonRowBlock({
  block,
  document,
  effectiveSpaceId,
  effectiveReadOnly,
  selectedRecord,
  recordsByEntity,
  onCreateRecord,
  onUpdateRecord,
  onNavigateCard,
  onRunAiTask,
  onSyncConnectorQuery,
}: BlockComponentProps<SpaceBlockFor<"button-row">>) {
  const [busyIndex, setBusyIndex] = useState<number | null>(null)
  const [feedback, setFeedback] = useState<{ kind: "ok" | "error"; text: string } | null>(null)
  const buttons = block.props.buttons ?? []

  if (buttons.length === 0 && block.props.label) {
    return (
      <div className="v3-button-row-wrap flex flex-col gap-2">
        <div className="v3-button-row" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
          <button
            type="button"
            className="v3-btn v3-btn--primary v3-btn-primary"
            disabled={effectiveReadOnly || busyIndex !== null}
            onClick={async () => {
              if (!block.props.aiTaskId || busyIndex !== null) return
              setBusyIndex(0)
              setFeedback(null)
              try {
                await onRunAiTask(block.props.aiTaskId, {})
              } catch (err) {
                setFeedback({
                  kind: "error",
                  text: err instanceof Error ? err.message : "Action could not run right now.",
                })
              } finally {
                setBusyIndex(null)
              }
            }}
          >
            {busyIndex === 0 && <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />}
            <span>{block.props.label}</span>
          </button>
        </div>
        {feedback && (
          <p
            role={feedback.kind === "error" ? "alert" : "status"}
            className={`v3-inline-feedback ${
              feedback.kind === "error" ? "v3-inline-feedback--error" : ""
            }`}
          >
            {feedback.text}
          </p>
        )}
      </div>
    )
  }

  return (
    <div className="v3-button-row-wrap flex flex-col gap-2">
      <div className="v3-button-row" style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem" }}>
        {buttons.map((btn, idx) => {
          const deterministicAction = btn.actionId ? document.actions?.[btn.actionId] : undefined
          const isNavOnly =
            Boolean(btn.targetCardId) || isPureNavigationAction(deterministicAction)
          const isBusy = busyIndex === idx
          const disabled = busyIndex !== null || (!isNavOnly && effectiveReadOnly)

          return (
            <button
              key={`${btn.label}-${idx}`}
              type="button"
              className={
                btn.variant === "primary"
                  ? "v3-btn v3-btn--primary v3-btn-primary"
                  : "v3-btn v3-btn--soft v3-btn-soft"
              }
              disabled={disabled}
              aria-busy={isBusy}
              onClick={async () => {
                if (busyIndex !== null) return
                setFeedback(null)

                if (btn.targetCardId) {
                  onNavigateCard(btn.targetCardId, btn.targetViewId)
                  return
                }

                if (btn.actionId && deterministicAction) {
                  setBusyIndex(idx)
                  try {
                    const currentRecord = resolveButtonCurrentRecord(
                      btn,
                      deterministicAction,
                      selectedRecord,
                      recordsByEntity,
                    )
                    await executeDeterministicAction({
                      action: deterministicAction,
                      spaceId: effectiveSpaceId,
                      currentRecord,
                      recordsByEntity,
                      onCreateRecord,
                      onUpdateRecord,
                      onNavigateCard,
                      onSyncConnectorQuery,
                    })
                  } catch (err) {
                    setFeedback({
                      kind: "error",
                      text: err instanceof Error ? err.message : "Could not run action.",
                    })
                  } finally {
                    setBusyIndex(null)
                  }
                  return
                }

                const taskId =
                  btn.aiTaskId ||
                  (!btn.actionId ? block.props.aiTaskId : undefined) ||
                  (btn.actionId && document.aiTasks?.[btn.actionId] ? btn.actionId : undefined)
                if (!taskId) return

                setBusyIndex(idx)
                try {
                  await onRunAiTask(taskId, {})
                } catch (err) {
                  setFeedback({
                    kind: "error",
                    text: err instanceof Error ? err.message : "Could not run task.",
                  })
                } finally {
                  setBusyIndex(null)
                }
              }}
            >
              {isBusy && <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" />}
              <span>{btn.label}</span>
            </button>
          )
        })}
      </div>

      {feedback && (
        <p
          role={feedback.kind === "error" ? "alert" : "status"}
          className={`v3-inline-feedback ${
            feedback.kind === "error" ? "v3-inline-feedback--error" : ""
          }`}
        >
          {feedback.text}
        </p>
      )}
    </div>
  )
}
