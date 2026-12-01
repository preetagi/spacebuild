import type { ComponentType } from "react"
import type { BlockType } from "@space-mango/spec"
import type { BlockComponentProps } from "./shared/types"

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyBlockComponent = ComponentType<BlockComponentProps<any>>
export type BlockLazyFactory = () => Promise<{ default: AnyBlockComponent }>

/**
 * Exhaustive lazy-loader registry keyed by every schema BlockType.
 * Uses raw `() => import(...)` factories only (no static barrel re-exports)
 * so Vite splits heavy blocks into distinct chunks with zero circular collapse.
 */
export const blockLoaderRegistry: Record<BlockType, BlockLazyFactory> = {
  stack: () => import("./stack"),
  columns: () => import("./columns"),
  section: () => import("./section"),
  "living-doc": () => import("./living-doc"),
  callout: () => import("./callout"),
  "rich-text": () => import("./rich-text"),
  divider: () => import("./divider"),
  table: () => import("./table"),
  kanban: () => import("./kanban"),
  calendar: () => import("./calendar"),
  gallery: () => import("./gallery"),
  timeline: () => import("./timeline"),
  chart: () => import("./chart"),
  "metric-row": () => import("./metric-row"),
  form: () => import("./form"),
  "quick-log": () => import("./quick-log"),
  checklist: () => import("./checklist"),
  "progress-bar": () => import("./progress-bar"),
  "streak-badge": () => import("./streak-badge"),
  "filter-bar": () => import("./filter-bar"),
  poll: () => import("./poll"),
  "card-link": () => import("./card-link"),
  "button-row": () => import("./button-row"),
  "reaction-bar": () => import("./reaction-bar"),
  "custom-widget": () => import("./custom-widget"),
  "view-tabs": () => import("./view-tabs"),
  "remix-banner": () => import("./remix-banner"),
  "space-embed": () => import("./space-embed"),
  "dependency-gantt": () => import("./dependency-gantt"),
  map: () => import("./map"),
  "capture-queue": () => import("./capture-queue"),
  "spaced-review": () => import("./spaced-review"),
  "time-tracker": () => import("./time-tracker"),
}

export const HEAVY_BLOCK_TYPES = new Set<BlockType>([
  "chart",
  "table",
  "living-doc",
  "custom-widget",
  "dependency-gantt",
  "map",
])
