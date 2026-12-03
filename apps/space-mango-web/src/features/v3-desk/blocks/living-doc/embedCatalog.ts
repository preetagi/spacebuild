import {
  blockRegistry,
  type BlockType,
  type SpaceBlock,
  type SpaceDocumentV3,
} from "@space-mango/spec"

export interface DocEmbedMenuItem {
  type: BlockType
  label: string
  subtitle: string
}

const EMBED_LABELS: Partial<Record<BlockType, { label: string; subtitle: string }>> = {
  "metric-row": { label: "Metric Row", subtitle: "Synced key numbers" },
  form: { label: "Input Form", subtitle: "Add entries straight into this Space" },
  table: { label: "Live Table", subtitle: "Searchable rows & CSV export" },
  chart: { label: "Live Chart", subtitle: "Visual bar, line, or donut breakdown" },
  kanban: { label: "Board Columns", subtitle: "Move items across stages" },
  calendar: { label: "Calendar", subtitle: "Schedule & monthly agenda" },
  gallery: { label: "Gallery", subtitle: "Visual cards with images & tags" },
  timeline: { label: "Timeline", subtitle: "Milestones by target date" },
  "progress-bar": { label: "Progress Bar", subtitle: "Track progress toward a goal" },
  "quick-log": { label: "Quick Log", subtitle: "One-tap entry button" },
  "streak-badge": { label: "Streak Badge", subtitle: "Daily consistency counter" },
  "filter-bar": { label: "Filter Bar", subtitle: "Search & filter live items" },
  poll: { label: "Team Poll", subtitle: "Collect votes from Space members" },
  checklist: { label: "Checklist", subtitle: "Interactive to-do items" },
  callout: { label: "Callout", subtitle: "Highlighted note or tip" },
  "rich-text": { label: "Text Block", subtitle: "Formatted note section" },
  divider: { label: "Divider", subtitle: "Visual section separator" },
  "card-link": { label: "Card Link", subtitle: "Jump to another Card in this Space" },
  "button-row": { label: "Action Buttons", subtitle: "Quick navigation or helper buttons" },
  "reaction-bar": { label: "Reactions & Cheer", subtitle: "Team encouragement bar" },
  "dependency-gantt": { label: "Dependency Gantt", subtitle: "Tasks with start/end dates & dependencies" },
  map: { label: "Map", subtitle: "Plot latitude & longitude coordinates" },
  "capture-queue": { label: "Capture Queue", subtitle: "Triage, classify, and resolve incoming items" },
  "spaced-review": { label: "Spaced Review", subtitle: "Active recall flashcards & due queue" },
  "time-tracker": { label: "Time Tracker", subtitle: "Start/stop session timer & duration log" },
  "custom-widget": { label: "Interactive Widget", subtitle: "Custom interactive Space tool" },
}

export const DOC_EMBED_MENU_ITEMS: DocEmbedMenuItem[] = (
  Object.keys(blockRegistry) as BlockType[]
)
  .filter((type) => blockRegistry[type].embeddableInDoc)
  .map((type) => ({
    type,
    label: EMBED_LABELS[type]?.label ?? type.replace(/-/g, " "),
    subtitle: EMBED_LABELS[type]?.subtitle ?? blockRegistry[type].description,
  }))

export function getEmbedDisplayLabel(block: SpaceBlock): string {
  return EMBED_LABELS[block.type]?.label ?? block.type.replace(/-/g, " ")
}

export function buildDefaultEmbedBlock(
  type: BlockType,
  document: SpaceDocumentV3,
): SpaceBlock {
  const id = `emb_${type}_${Date.now()}`
  const entityIds = Object.keys(document.entities || {})
  const firstEntityId = entityIds[0] || "tasks"
  const entity = document.entities?.[firstEntityId]
  const fieldIds = Object.keys(entity?.fields || {})
  const firstQueryId = Object.keys(document.queries || {})[0]
  const firstCardId = document.cards?.[0]?.id || "crd_main"

  const numericField =
    fieldIds.find((f) => {
      const t = entity?.fields[f]?.type
      return t === "number" || t === "currency" || t === "progress" || t === "rating"
    }) ||
    fieldIds[1] ||
    fieldIds[0] ||
    "value"
  const labelField =
    fieldIds.find((f) => entity?.fields[f]?.type === "string") || fieldIds[0] || "name"
  const groupField =
    fieldIds.find((f) => (entity?.fields[f]?.options?.length ?? 0) > 0) ||
    fieldIds[1] ||
    fieldIds[0] ||
    "status"
  const dateField =
    fieldIds.find((f) => {
      const t = entity?.fields[f]?.type
      return t === "date" || t === "datetime"
    }) || fieldIds[0]
  const latField =
    fieldIds.find((f) => /lat/i.test(f)) || numericField || "latitude"
  const lngField =
    fieldIds.find((f) => /lon|lng/i.test(f)) || numericField || "longitude"

  switch (type) {
    case "metric-row":
      return {
        id,
        schemaVersion: 1,
        type: "metric-row",
        props: {
          items: firstQueryId
            ? [{ label: firstQueryId.replace(/^qry_/, "").replace(/_/g, " "), queryId: firstQueryId }]
            : [{ label: "Total", value: 0 }],
        },
      }
    case "form":
      return {
        id,
        schemaVersion: 1,
        type: "form",
        props: { mode: "create", entityId: firstEntityId, fieldIds, submitLabel: "Add entry" },
      }
    case "table":
      return {
        id,
        schemaVersion: 1,
        type: "table",
        props: {
          entityId: firstEntityId,
          fieldIds,
          rowActions: ["edit", "delete", "open_detail"],
          searchable: true,
        },
      }
    case "chart":
      return {
        id,
        schemaVersion: 1,
        type: "chart",
        props: {
          chartType: "bar",
          entityId: firstEntityId,
          xFieldId: labelField,
          yFieldId: numericField,
        },
      }
    case "kanban":
      return {
        id,
        schemaVersion: 1,
        type: "kanban",
        props: {
          title: entity?.label || "Board",
          entityId: firstEntityId,
          groupFieldId: groupField,
          labelFieldId: labelField,
          fieldIds,
        },
      }
    case "calendar":
      return {
        id,
        schemaVersion: 1,
        type: "calendar",
        props: { entityId: firstEntityId, dateFieldId: dateField, titleFieldId: labelField },
      }
    case "gallery":
      return {
        id,
        schemaVersion: 1,
        type: "gallery",
        props: { entityId: firstEntityId, titleFieldId: labelField, fieldIds },
      }
    case "timeline":
      return {
        id,
        schemaVersion: 1,
        type: "timeline",
        props: { entityId: firstEntityId, startDateFieldId: dateField, titleFieldId: labelField },
      }
    case "progress-bar":
      return {
        id,
        schemaVersion: 1,
        type: "progress-bar",
        props: { title: "Progress", queryId: firstQueryId, targetValue: 100 },
      }
    case "quick-log":
      return {
        id,
        schemaVersion: 1,
        type: "quick-log",
        props: { entityId: firstEntityId, buttonLabel: `Quick add ${entity?.label || "entry"}` },
      }
    case "streak-badge":
      return {
        id,
        schemaVersion: 1,
        type: "streak-badge",
        props: { entityId: firstEntityId, dateFieldId: dateField, title: "Current streak" },
      }
    case "filter-bar":
      return {
        id,
        schemaVersion: 1,
        type: "filter-bar",
        props: { entityId: firstEntityId, searchEnabled: true },
      }
    case "poll":
      return {
        id,
        schemaVersion: 1,
        type: "poll",
        props: { question: "What should we do next?", options: ["Option A", "Option B"] },
      }
    case "checklist":
      return {
        id,
        schemaVersion: 1,
        type: "checklist",
        props: {
          title: "Checklist",
          items: [{ id: "chk_1", label: "First item", checked: false }],
        },
      }
    case "callout":
      return {
        id,
        schemaVersion: 1,
        type: "callout",
        props: { title: "Note", body: "Key takeaway for this Space.", variant: "mango" },
      }
    case "rich-text":
      return {
        id,
        schemaVersion: 1,
        type: "rich-text",
        props: { content: "Write a focused note here." },
      }
    case "divider":
      return { id, schemaVersion: 1, type: "divider", props: {} }
    case "card-link":
      return {
        id,
        schemaVersion: 1,
        type: "card-link",
        props: { label: document.cards?.[0]?.title || "Open Card", targetCardId: firstCardId },
      }
    case "button-row":
      return {
        id,
        schemaVersion: 1,
        type: "button-row",
        props: {
          buttons: [{ label: "Open Card", targetCardId: firstCardId, variant: "primary" }],
        },
      }
    case "reaction-bar":
      return {
        id,
        schemaVersion: 1,
        type: "reaction-bar",
        props: { title: "Celebrations", emojis: ["🥭", "✨", "🎉", "🔥", "🙌"] },
      }
    case "dependency-gantt":
      return {
        id,
        schemaVersion: 1,
        type: "dependency-gantt",
        props: {
          title: "Dependency Gantt",
          entityId: firstEntityId,
          startDateFieldId: dateField || "startDate",
          endDateFieldId: dateField || "endDate",
          titleFieldId: labelField,
        },
      }
    case "map":
      return {
        id,
        schemaVersion: 1,
        type: "map",
        props: {
          title: "Map",
          entityId: firstEntityId,
          latitudeFieldId: latField,
          longitudeFieldId: lngField,
          titleFieldId: labelField,
        },
      }
    case "capture-queue":
      return {
        id,
        schemaVersion: 1,
        type: "capture-queue",
        props: {
          title: "Capture Queue",
          entityId: firstEntityId,
          statusFieldId: groupField,
          titleFieldId: labelField,
        },
      }
    case "spaced-review":
      return {
        id,
        schemaVersion: 1,
        type: "spaced-review",
        props: {
          title: "Spaced Review",
          entityId: firstEntityId,
          promptFieldId: labelField,
        },
      }
    case "time-tracker":
      return {
        id,
        schemaVersion: 1,
        type: "time-tracker",
        props: {
          title: "Time Tracker",
          entityId: firstEntityId,
          titleFieldId: labelField,
        },
      }
    case "custom-widget":
      return {
        id,
        schemaVersion: 1,
        type: "custom-widget",
        props: {
          widgetId: `w_${Date.now()}`,
          title: "Interactive Widget",
          version: 1,
          html: "<div style='padding:12px;font-family:sans-serif;'>Interactive widget ready.</div>",
          heightMode: "auto",
          boundEntityIds: firstEntityId ? [firstEntityId] : [],
          capabilities: ["read"],
        },
      }
    default:
      return {
        id,
        schemaVersion: 1,
        type: "callout",
        props: { title: "Live element", body: "Synced to your Space.", variant: "info" },
      }
  }
}

/**
 * Backward-compatible reader for legacy 6-component `spaceEmbed` attrs.
 */
export function resolveLegacySpaceEmbedBlock(
  attrs: Record<string, unknown>,
  document: SpaceDocumentV3,
): SpaceBlock {
  const component = String(attrs.component || "MetricRow")
  const embedId = String(attrs.embedId || `emb_${component}`)
  const entityId =
    typeof attrs.entityId === "string" && attrs.entityId
      ? attrs.entityId
      : Object.keys(document.entities || {})[0] || "tasks"
  const queryIds = Array.isArray(attrs.queryIds) ? (attrs.queryIds as string[]) : undefined
  const embedProps = (attrs.props as Record<string, unknown>) || {}
  const entity = document.entities?.[entityId]
  const fieldIds = Object.keys(entity?.fields || {})

  if (component === "MetricRow") {
    const items = (queryIds || Object.keys(document.queries || {})).map((qid) => ({
      label: qid.replace(/^qry_/, "").replace(/_/g, " "),
      queryId: qid,
    }))
    return { id: embedId, schemaVersion: 1, type: "metric-row", props: { items } }
  }
  if (component === "EntityForm") {
    return {
      id: embedId,
      schemaVersion: 1,
      type: "form",
      props: {
        mode: "create",
        entityId,
        fieldIds,
        submitLabel: (embedProps.submitLabel as string) || "Add entry",
      },
    }
  }
  if (component === "EntityTable") {
    return {
      id: embedId,
      schemaVersion: 1,
      type: "table",
      props: {
        entityId,
        fieldIds,
        rowActions: ["edit", "delete", "open_detail"],
        searchable: true,
      },
    }
  }
  if (component === "Chart") {
    const numericField =
      fieldIds.find((f) => {
        const t = entity?.fields[f]?.type
        return t === "number" || t === "currency" || t === "progress" || t === "rating"
      }) ||
      fieldIds[1] ||
      fieldIds[0] ||
      "value"
    const labelField =
      fieldIds.find((f) => entity?.fields[f]?.type === "string") || fieldIds[0] || "name"
    return {
      id: embedId,
      schemaVersion: 1,
      type: "chart",
      props: {
        chartType: (embedProps.chartType as "bar" | "line" | "area" | "donut") || "bar",
        entityId,
        xFieldId: labelField,
        yFieldId: numericField,
      },
    }
  }
  if (component === "KanbanBoard") {
    const groupFieldId =
      (embedProps.groupFieldId as string) ||
      fieldIds.find((f) => (entity?.fields[f]?.options?.length ?? 0) > 0) ||
      fieldIds[1] ||
      fieldIds[0] ||
      "status"
    return {
      id: embedId,
      schemaVersion: 1,
      type: "kanban",
      props: {
        title: (embedProps.title as string) || entity?.label || "Board",
        entityId,
        groupFieldId,
        labelFieldId: fieldIds[0],
        fieldIds,
      },
    }
  }
  if (component === "ReactionBar") {
    return {
      id: embedId,
      schemaVersion: 1,
      type: "reaction-bar",
      props: {
        title: (embedProps.title as string) || "Celebrations",
        emojis: (embedProps.emojis as string[]) || ["🥭", "✨", "🎉", "🔥", "🙌"],
      },
    }
  }
  return {
    id: embedId,
    schemaVersion: 1,
    type: "callout",
    props: {
      title: `Live ${component}`,
      body: "Interactive Space element synced to your entries.",
      variant: "mango",
    },
  }
}
