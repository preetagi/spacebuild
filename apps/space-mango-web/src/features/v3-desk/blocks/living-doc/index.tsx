import type { SpaceBlockFor } from "@space-mango/spec"
import { LivingDocCard } from "../../LivingDocCard"
import type { BlockComponentProps } from "../shared/types"

/**
 * Renders a Living Doc inside any Card view (`stack`, `columns`, `section`)
 * with responsive min-width containment so side-by-side layouts stack cleanly on mobile.
 */
export default function LivingDocBlock({
  block,
  document,
  effectiveSpaceId,
  access,
  effectiveReadOnly,
  recordsByEntity,
  queries,
  reactions,
  selectedRecord,
  onSelectRecord,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
  onOpenDetailView,
  onNavigateCard,
  onExportCsv,
  onRunAiTask,
  onToggleReaction,
}: BlockComponentProps<SpaceBlockFor<"living-doc">>) {
  const docSpec = document.docs?.[block.props.docId]

  if (!effectiveSpaceId) {
    return (
      <div className="v3-block-rich-text" style={{ minWidth: 0 }}>
        {(block.props.title ?? docSpec?.title) && (
          <h3 className="v3-block-title">{block.props.title ?? docSpec?.title}</h3>
        )}
        <p className="v3-muted-note">{docSpec?.initialMarkdown ?? ""}</p>
      </div>
    )
  }

  return (
    <div className="v3-block-living-doc" style={{ minWidth: 0, width: "100%" }}>
      <LivingDocCard
        spaceId={effectiveSpaceId}
        docId={block.props.docId}
        initialTitle={block.props.title ?? docSpec?.title}
        access={access}
        readOnly={effectiveReadOnly}
        document={document}
        recordsByEntity={recordsByEntity}
        queries={queries}
        reactions={reactions}
        selectedRecord={selectedRecord}
        onSelectRecord={onSelectRecord}
        onCreateRecord={onCreateRecord}
        onUpdateRecord={onUpdateRecord}
        onDeleteRecord={onDeleteRecord}
        onOpenDetailView={onOpenDetailView}
        onNavigateCard={onNavigateCard}
        onExportCsv={onExportCsv}
        onRunAiTask={onRunAiTask}
        onToggleReaction={onToggleReaction}
      />
    </div>
  )
}
