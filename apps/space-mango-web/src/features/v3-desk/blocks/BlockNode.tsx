import { lazy, Suspense, useMemo, useState } from "react"
import type { BlockType, SpaceBlock as BlockSpec } from "@space-mango/spec"
import type { SpaceRecord } from "../desk/ui-types"
import { RowDetailDrawer } from "../RowDetailDrawer"
import { blockLoaderRegistry, HEAVY_BLOCK_TYPES, type AnyBlockComponent } from "./registry"
import { BlockErrorBoundary } from "./shared/ErrorBoundary"
import { LazyMount } from "./shared/LazyMount"
import { canWriteAccess } from "./shared/formatters"
import type { BlockComponentProps, BlockRendererProps } from "./shared/types"
import { useViewFilter } from "./shared/viewFilterStore"

const LAZY_BLOCK_COMPONENTS: Partial<Record<BlockType, AnyBlockComponent>> = Object.fromEntries(
  (Object.keys(blockLoaderRegistry) as BlockType[]).map((type) => [
    type,
    lazy(blockLoaderRegistry[type]),
  ]),
)

function UnknownBlockFallback() {
  return (
    <div className="v3-block-empty" role="status">
      This Card section will appear once its setup is complete.
    </div>
  )
}

export function BlockNode(props: BlockRendererProps) {
  const { block } = props
  const effectiveSpaceId = props.spaceId || props.document.spaceId || ""
  const effectiveReadOnly = Boolean(props.readOnly) || !canWriteAccess(props.access)
  const resolvedThemeKey =
    props.themeKey ??
    (typeof props.document.theme === "string"
      ? props.document.theme
      : props.document.theme?.preset)

  const filterScopeKey = `${effectiveSpaceId}:${props.cardId}:${props.viewId || "active"}`
  const [resolvedViewFilter, setResolvedViewFilter] = useViewFilter(
    filterScopeKey,
    props.viewFilter,
    props.onViewFilterChange,
  )

  const [drawerTarget, setDrawerTarget] = useState<{
    entityId: string
    recordId: string
  } | null>(null)
  const [drawerSaving, setDrawerSaving] = useState(false)

  const drawerRecord = useMemo(() => {
    if (!drawerTarget) return null
    const list = props.recordsByEntity[drawerTarget.entityId] ?? []
    return list.find((item) => item.id === drawerTarget.recordId) ?? null
  }, [drawerTarget, props.recordsByEntity])

  const openRowDetail = (entityId: string, record: SpaceRecord) => {
    props.onSelectRecord(record)
    if (props.onOpenRowDetail) {
      props.onOpenRowDetail(entityId, record)
      return
    }
    setDrawerTarget({ entityId, recordId: record.id })
  }

  const renderChild = (child: BlockSpec) => (
    <BlockNode key={child.id} {...props} block={child} />
  )

  const LazyBlock = LAZY_BLOCK_COMPONENTS[block.type] ?? null
  const isHeavy = HEAVY_BLOCK_TYPES.has(block.type)
  const isDocEmbed = props.cardId === "doc-embed" && block.type !== "stack" && block.type !== "columns" && block.type !== "section"

  const componentProps: BlockComponentProps = {
    ...props,
    effectiveSpaceId,
    effectiveReadOnly,
    resolvedThemeKey,
    resolvedViewFilter,
    setResolvedViewFilter,
    openRowDetail,
    renderChild,
  }

  const renderedBlock = !LazyBlock ? (
    <UnknownBlockFallback />
  ) : (
    <BlockErrorBoundary blockType={block.type}>
      <Suspense fallback={isHeavy ? <p className="v3-muted-note">Loading…</p> : null}>
        <LazyBlock {...componentProps} />
      </Suspense>
    </BlockErrorBoundary>
  )

  return (
    <>
      {isDocEmbed ? <LazyMount>{renderedBlock}</LazyMount> : renderedBlock}
      {!props.onOpenRowDetail && drawerTarget && (
        <RowDetailDrawer
          open={Boolean(drawerRecord)}
          onOpenChange={(open) => {
            if (!open) setDrawerTarget(null)
          }}
          entityId={drawerTarget.entityId}
          entity={props.document.entities?.[drawerTarget.entityId]}
          record={drawerRecord}
          readOnly={effectiveReadOnly}
          saving={drawerSaving}
          spaceId={effectiveSpaceId}
          actorId={props.actorId}
          candidateRecords={Object.values(props.recordsByEntity).flat()}
          onOpenLinkedRecord={(targetEntityId, targetRecordId) => {
            setDrawerTarget({ entityId: targetEntityId, recordId: targetRecordId })
          }}
          onSave={async (recordId, values) => {
            setDrawerSaving(true)
            try {
              await props.onUpdateRecord(drawerTarget.entityId, recordId, values)
              setDrawerTarget(null)
            } finally {
              setDrawerSaving(false)
            }
          }}
          onDelete={
            effectiveReadOnly
              ? undefined
              : async (recordId) => {
                  await props.onDeleteRecord(drawerTarget.entityId, recordId)
                  setDrawerTarget(null)
                }
          }
        />
      )}
    </>
  )
}
