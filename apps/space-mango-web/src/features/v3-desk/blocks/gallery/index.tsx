import { useMemo, useState } from "react"
import { Image as ImageIcon, Star } from "lucide-react"
import type { SpaceBlockFor, SpaceEntityDefinition as EntitySpec } from "@space-mango/spec"
import {
  applyViewFilter,
  formatCurrencyValue,
  isSafeImageUrl,
  normalizeTagsValue,
  pickPrimaryLabelField,
  pickStatusField,
  statusToneClass,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"
import type { SpaceRecord } from "../../desk/ui-types"

function GalleryCardItem({
  record,
  entity,
  imageFieldId,
  titleFieldId,
  statusFieldId,
  tagFieldId,
  ratingFieldId,
  currencyFieldId,
  onOpen,
}: {
  record: SpaceRecord
  entity: EntitySpec
  imageFieldId?: string
  titleFieldId?: string
  statusFieldId?: string
  tagFieldId?: string
  ratingFieldId?: string
  currencyFieldId?: string
  onOpen: () => void
}) {
  const [imgFailed, setImgFailed] = useState(false)
  const rawImg = imageFieldId ? String(record.values[imageFieldId] ?? "").trim() : ""
  const hasImage = Boolean(rawImg && isSafeImageUrl(rawImg) && !imgFailed)
  const title = titleFieldId
    ? String(record.values[titleFieldId] ?? `${entity.label} entry`)
    : `${entity.label} entry`
  const statusVal = statusFieldId ? record.values[statusFieldId] : undefined
  const tags = tagFieldId ? normalizeTagsValue(record.values[tagFieldId]) : []
  const ratingVal = ratingFieldId ? Number(record.values[ratingFieldId] ?? 0) : 0
  const maxRating = ratingFieldId
    ? Math.max(1, Math.min(10, Math.round(entity.fields[ratingFieldId]?.maxRating ?? 5)))
    : 5
  const currencyField = currencyFieldId ? entity.fields[currencyFieldId] : undefined
  const currencyVal = currencyFieldId ? record.values[currencyFieldId] : undefined

  return (
    <button type="button" className="v3-gallery-card" onClick={onOpen}>
      <div className="v3-gallery-cover">
        {hasImage ? (
          <img
            src={rawImg}
            alt={title}
            className="v3-gallery-img"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <div className="v3-gallery-cover-placeholder" aria-hidden="true">
            <ImageIcon size={18} strokeWidth={1.5} />
          </div>
        )}
        {statusVal !== undefined && statusVal !== null && statusVal !== "" && (
          <span className={`v3-status-pill v3-gallery-status ${statusToneClass(statusVal)}`}>
            {String(statusVal)}
          </span>
        )}
      </div>
      <div className="v3-gallery-body">
        <div className="v3-gallery-title-row">
          <strong className="v3-gallery-title">{title}</strong>
          {currencyField && currencyVal !== undefined && currencyVal !== null && currencyVal !== "" && (
            <span className="v3-gallery-price tabular-nums">
              {formatCurrencyValue(currencyVal, currencyField.currencyCode)}
            </span>
          )}
        </div>
        {ratingVal > 0 && (
          <div className="v3-rating-stars" aria-label={`${ratingVal} out of ${maxRating}`}>
            {Array.from({ length: maxRating }, (_, idx) => idx + 1).map((n) => (
              <Star
                key={n}
                size={16}
                strokeWidth={1.5}
                className={n <= ratingVal ? "v3-rating-star--filled" : "v3-rating-star--empty"}
                fill={n <= ratingVal ? "currentColor" : "none"}
                aria-hidden="true"
              />
            ))}
          </div>
        )}
        {tags.length > 0 && (
          <div className="v3-tags-row">
            {tags.slice(0, 3).map((tag) => (
              <span key={tag} className="v3-tag-chip">
                {tag}
              </span>
            ))}
          </div>
        )}
      </div>
    </button>
  )
}

export default function GalleryBlock({
  block,
  document,
  recordsByEntity,
  resolvedViewFilter,
  openRowDetail,
}: BlockComponentProps<SpaceBlockFor<"gallery">>) {
  const entity = document.entities[block.props.entityId]
  const records = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Gallery is waiting for its items.
      </div>
    )
  }

  const fields = Object.entries(entity.fields)
  const imageFieldId =
    block.props.imageFieldId || fields.find(([, f]) => f.type === "image")?.[0]
  const titleFieldId = pickPrimaryLabelField(entity, [
    block.props.titleFieldId,
    block.props.labelFieldId,
    ...(block.props.fieldIds ?? []),
  ])
  const statusFieldId = pickStatusField(entity, [block.props.statusFieldId])
  const tagFieldId =
    block.props.tagFieldId ||
    block.props.tagsFieldId ||
    fields.find(([, f]) => f.type === "tags")?.[0]
  const ratingFieldId =
    block.props.ratingFieldId || fields.find(([, f]) => f.type === "rating")?.[0]
  const currencyFieldId = fields.find(
    ([, f]) => f.type === "currency" || f.type === "number",
  )?.[0]

  return (
    <div className="v3-gallery-block">
      {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
      {records.length === 0 ? (
        <div className="v3-table-empty" role="status">
          <p>No {entity.label.toLowerCase()} yet</p>
          <span>Add your first entry to fill this gallery</span>
        </div>
      ) : (
        <div className="v3-gallery-grid">
          {records.map((rec) => (
            <GalleryCardItem
              key={rec.id}
              record={rec}
              entity={entity}
              imageFieldId={imageFieldId}
              titleFieldId={titleFieldId}
              statusFieldId={statusFieldId}
              tagFieldId={tagFieldId}
              ratingFieldId={ratingFieldId}
              currencyFieldId={currencyFieldId}
              onOpen={() => openRowDetail(block.props.entityId, rec)}
            />
          ))}
        </div>
      )}
    </div>
  )
}
