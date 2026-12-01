import type { SpaceBlockFor } from "@space-mango/spec"
import { executeCardWidgetAction, runQuery } from "../../api"
import { CustomWidgetFrame } from "../../CustomWidgetFrame"
import type { BlockComponentProps } from "../shared/types"

export default function CustomWidgetBlock({
  block,
  effectiveSpaceId,
  cardId,
  effectiveReadOnly,
  resolvedThemeKey,
  recordsByEntity,
  queries,
  actorId,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
  onRunQuery,
  onWidgetAction,
  subscribeRecordsUpdated,
}: BlockComponentProps<SpaceBlockFor<"custom-widget">>) {
  return (
    <div className="v3-live-card-frame-wrap">
      <CustomWidgetFrame
        spaceId={effectiveSpaceId}
        cardId={cardId}
        widgetId={block.props.widgetId}
        title={block.props.title}
        html={block.props.html}
        heightMode={block.props.heightMode}
        minHeightPx={block.props.minHeightPx}
        maxHeightPx={block.props.maxHeightPx}
        boundEntityIds={block.props.boundEntityIds ?? []}
        capabilities={block.props.capabilities ?? ["read"]}
        readOnly={effectiveReadOnly}
        themeKey={resolvedThemeKey}
        recordsByEntity={recordsByEntity}
        queries={queries}
        onCreateRecord={(entityId, values) => onCreateRecord(entityId, values)}
        onUpdateRecord={(entityId, recordId, values) => onUpdateRecord(entityId, recordId, values)}
        onDeleteRecord={(entityId, recordId) => onDeleteRecord(entityId, recordId)}
        onRunQuery={
          onRunQuery ?? ((queryId) => runQuery(effectiveSpaceId, queryId, { actorId }))
        }
        onWidgetAction={
          onWidgetAction ??
          ((input) =>
            executeCardWidgetAction(
              effectiveSpaceId,
              cardId,
              { ...input, widgetId: block.props.widgetId },
              { actorId },
            ))
        }
        subscribeRecordsUpdated={subscribeRecordsUpdated}
      />
    </div>
  )
}
