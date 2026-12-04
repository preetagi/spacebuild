import type { SpaceBlockFor } from "@space-mango/spec"
import type { BlockComponentProps } from "../shared/types"

export default function ViewTabsBlock({
  block,
  cardId,
  document,
  onNavigateCard,
}: BlockComponentProps<SpaceBlockFor<"view-tabs">>) {
  const card = document.cards?.find((c) => c.id === cardId)
  const views = card?.views ?? []
  const allowedIds = block.props.viewIds
  const visibleViews =
    allowedIds && allowedIds.length > 0
      ? views.filter((v) => allowedIds.includes(v.id))
      : views

  if (visibleViews.length === 0) return null

  return (
    <div className="v3-view-tabs" role="tablist" style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
      {visibleViews.map((view) => {
        const active = view.id === block.props.activeViewId
        return (
          <button
            key={view.id}
            type="button"
            role="tab"
            aria-selected={active}
            className={`v3-btn ${active ? "v3-btn-primary" : "v3-btn-ghost"}`}
            onClick={() => onNavigateCard(cardId, view.id)}
          >
            {view.label}
          </button>
        )
      })}
    </div>
  )
}
