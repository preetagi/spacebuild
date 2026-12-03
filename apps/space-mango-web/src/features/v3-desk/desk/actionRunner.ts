import type { SpaceActionDefinition, SpaceActionStep } from "@space-mango/spec"
import { authenticatedFetch } from "@/auth/client"
import type { BlockRecordWriteResult } from "../blocks/shared/types"
import type { SpaceRecord } from "./ui-types"

export interface ExecuteDeterministicActionParams {
  action: SpaceActionDefinition
  spaceId?: string
  currentRecord?: SpaceRecord | null
  recordsByEntity: Record<string, SpaceRecord[]>
  onCreateRecord: (
    entityId: string,
    values: Record<string, unknown>,
  ) => Promise<BlockRecordWriteResult | unknown>
  onUpdateRecord: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
    recordVersion?: number,
  ) => Promise<BlockRecordWriteResult | unknown>
  onNavigateCard: (cardId: string, viewId?: string) => void
  onSyncConnectorQuery?: (queryId: string) => Promise<unknown>
  onOpenUrl?: (url: string) => void
}

export interface ExecuteDeterministicActionResult {
  executedSteps: number
  notice?: string
}

function resolveTargetRecord(
  entityId: string | undefined,
  currentRecord: SpaceRecord | null | undefined,
  updatedRecordsByKey: Map<string, SpaceRecord>,
): { entityId: string; record: SpaceRecord } | null {
  if (currentRecord && (!entityId || currentRecord.entityId === entityId)) {
    const cached = updatedRecordsByKey.get(`${currentRecord.entityId}:${currentRecord.id}`)
    return { entityId: currentRecord.entityId, record: cached ?? currentRecord }
  }
  return null
}

function isWriteResultWithRecord(result: unknown): result is { record: SpaceRecord } {
  return (
    Boolean(result) &&
    typeof result === "object" &&
    "record" in (result as Record<string, unknown>) &&
    Boolean((result as { record?: SpaceRecord }).record)
  )
}

/**
 * Executes a deterministic Space action ($0 LLM token cost) step-by-step.
 */
export async function executeDeterministicAction({
  action,
  spaceId,
  currentRecord,
  recordsByEntity: _recordsByEntity,
  onCreateRecord,
  onUpdateRecord,
  onNavigateCard,
  onSyncConnectorQuery,
  onOpenUrl,
}: ExecuteDeterministicActionParams): Promise<ExecuteDeterministicActionResult> {
  void _recordsByEntity
  const steps = (Array.isArray(action.steps) ? action.steps : []) as Array<
    SpaceActionStep | { kind: "open_url"; url?: string }
  >
  if (steps.length === 0) {
    return { executedSteps: 0 }
  }

  // Track in-flight record mutations across sequential steps so chained updates read fresh values.
  const updatedRecordsByKey = new Map<string, SpaceRecord>()
  let activeRecord = currentRecord ?? null
  let executedSteps = 0

  for (const step of steps) {
    switch (step.kind) {
      case "set_fields": {
        const target = resolveTargetRecord(
          step.entityId || action.entityId,
          activeRecord,
          updatedRecordsByKey,
        )
        if (!target) {
          return {
            executedSteps,
            notice: "Select a record first to run this action.",
          }
        }
        const res = await onUpdateRecord(
          target.entityId,
          target.record.id,
          step.values,
          target.record.recordVersion,
        )
        const nextRecord: SpaceRecord = isWriteResultWithRecord(res)
          ? res.record
          : {
              ...target.record,
              values: { ...target.record.values, ...step.values },
              recordVersion: target.record.recordVersion + 1,
            }
        updatedRecordsByKey.set(`${target.entityId}:${target.record.id}`, nextRecord)
        if (activeRecord?.id === target.record.id) {
          activeRecord = nextRecord
        }
        executedSteps += 1
        break
      }

      case "increment_field": {
        const target = resolveTargetRecord(
          step.entityId || action.entityId,
          activeRecord,
          updatedRecordsByKey,
        )
        if (!target) {
          return {
            executedSteps,
            notice: "Select a record first to run this action.",
          }
        }
        const raw = target.record.values[step.fieldId]
        const numeric = typeof raw === "number" ? raw : Number(raw)
        const currentValue = Number.isFinite(numeric) ? numeric : 0
        const delta = typeof step.delta === "number" && Number.isFinite(step.delta) ? step.delta : 1
        const nextValues = { [step.fieldId]: currentValue + delta }

        const res = await onUpdateRecord(
          target.entityId,
          target.record.id,
          nextValues,
          target.record.recordVersion,
        )
        const nextRecord: SpaceRecord = isWriteResultWithRecord(res)
          ? res.record
          : {
              ...target.record,
              values: { ...target.record.values, ...nextValues },
              recordVersion: target.record.recordVersion + 1,
            }
        updatedRecordsByKey.set(`${target.entityId}:${target.record.id}`, nextRecord)
        if (activeRecord?.id === target.record.id) {
          activeRecord = nextRecord
        }
        executedSteps += 1
        break
      }

      case "create_record": {
        const res = await onCreateRecord(step.entityId, step.values)
        if (isWriteResultWithRecord(res)) {
          updatedRecordsByKey.set(`${step.entityId}:${res.record.id}`, res.record)
          if (!activeRecord) {
            activeRecord = res.record
          }
        }
        executedSteps += 1
        break
      }

      case "navigate_card": {
        onNavigateCard(step.targetCardId, step.targetViewId)
        executedSteps += 1
        break
      }

      case "sync_connector": {
        if (onSyncConnectorQuery) {
          await onSyncConnectorQuery(step.queryId)
        } else {
          if (!spaceId) {
            throw new Error("Space ID is required to sync connector query.")
          }
          const path = `/api/v3/spaces/${encodeURIComponent(spaceId)}/queries/${encodeURIComponent(step.queryId)}/sync`
          const response =
            typeof window !== "undefined"
              ? await authenticatedFetch(path, { method: "POST" })
              : await fetch(path, { method: "POST" })
          if (!response.ok) {
            throw new Error(`Connector sync failed (${response.status})`)
          }
        }
        executedSteps += 1
        break
      }

      case "open_url": {
        const rawUrl = String(step.url ?? "").trim()
        let parsed: URL
        try {
          parsed = new URL(rawUrl)
        } catch {
          throw new Error("Invalid URL for open_url action step.")
        }
        if (parsed.protocol !== "https:") {
          throw new Error("Only https:// URLs are allowed for open_url action step.")
        }
        if (onOpenUrl) {
          onOpenUrl(parsed.toString())
        } else if (typeof window !== "undefined" && typeof window.open === "function") {
          window.open(parsed.toString(), "_blank", "noopener,noreferrer")
        }
        executedSteps += 1
        break
      }
    }
  }

  return { executedSteps }
}
