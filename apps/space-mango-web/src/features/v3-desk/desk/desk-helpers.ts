import type {
  CardAccess as CardAccessLevel,
  SpaceCardDefinition as CardSpec,
  SpaceDocumentV3,
  SpaceRole,
} from "@space-mango/spec"
import type {
  CanvasPoint,
  DeskLayoutMode,
  NebulaMessage,
  NebulaMessageBlock,
} from "./ui-types"

export const DEFAULT_SPACE_CLUSTER_WIDTH = 1240

const CANVAS_MIN_ZOOM = 0.45
const CANVAS_MAX_ZOOM = 1.5
const DEFAULT_CLUSTER_HEIGHT = 760

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value
}

function clampCanvasZoom(zoom: number, fallback = 1): number {
  const candidate = typeof zoom === "number" && Number.isFinite(zoom) ? zoom : fallback
  return Math.min(CANVAS_MAX_ZOOM, Math.max(CANVAS_MIN_ZOOM, candidate))
}

export function resolveEffectiveLayoutMode(
  layoutMode: DeskLayoutMode,
  isMobileViewport: boolean,
): DeskLayoutMode {
  return isMobileViewport ? "sidebar" : layoutMode
}

export function computeNextLeftSpaceOrigin(
  existingOrigins: Record<string, CanvasPoint>,
  clusterWidth = DEFAULT_SPACE_CLUSTER_WIDTH,
): CanvasPoint {
  const width =
    typeof clusterWidth === "number" && Number.isFinite(clusterWidth) && clusterWidth > 0
      ? clusterWidth
      : DEFAULT_SPACE_CLUSTER_WIDTH
  const origins = existingOrigins && typeof existingOrigins === "object" ? Object.values(existingOrigins) : []
  const xs = origins
    .map((pt) => pt?.x)
    .filter((x): x is number => typeof x === "number" && Number.isFinite(x))
  if (xs.length === 0) {
    return { x: 0, y: 0 }
  }
  const minX = Math.min(...xs)
  return { x: normalizeZero(minX - width), y: 0 }
}

export function computePanToSpaceOrigin(
  origin: CanvasPoint,
  zoom: number,
  padding: CanvasPoint = { x: 48, y: 24 },
): CanvasPoint {
  const safeZoom = clampCanvasZoom(zoom, 1)
  const ox = typeof origin?.x === "number" && Number.isFinite(origin.x) ? origin.x : 0
  const oy = typeof origin?.y === "number" && Number.isFinite(origin.y) ? origin.y : 0
  const px = typeof padding?.x === "number" && Number.isFinite(padding.x) ? padding.x : 48
  const py = typeof padding?.y === "number" && Number.isFinite(padding.y) ? padding.y : 24
  return {
    x: normalizeZero(Math.round(-ox * safeZoom + px)),
    y: normalizeZero(Math.round(-oy * safeZoom + py)),
  }
}

export function computeFitAllViewport(
  origins: Record<string, CanvasPoint>,
  viewportWidth: number,
  viewportHeight: number,
  clusterWidth = DEFAULT_SPACE_CLUSTER_WIDTH,
): { pan: CanvasPoint; zoom: number } {
  const validPoints = (origins && typeof origins === "object" ? Object.values(origins) : []).filter(
    (pt): pt is CanvasPoint =>
      Boolean(pt) &&
      typeof pt.x === "number" &&
      Number.isFinite(pt.x) &&
      typeof pt.y === "number" &&
      Number.isFinite(pt.y),
  )

  if (validPoints.length === 0) {
    return { pan: { x: 0, y: 0 }, zoom: 1 }
  }

  const minX = Math.min(...validPoints.map((pt) => pt.x))
  const minY = Math.min(...validPoints.map((pt) => pt.y))

  if (
    typeof viewportWidth !== "number" ||
    !Number.isFinite(viewportWidth) ||
    viewportWidth <= 0 ||
    typeof viewportHeight !== "number" ||
    !Number.isFinite(viewportHeight) ||
    viewportHeight <= 0
  ) {
    return {
      pan: computePanToSpaceOrigin({ x: minX, y: minY }, 1),
      zoom: 1,
    }
  }

  const width =
    typeof clusterWidth === "number" && Number.isFinite(clusterWidth) && clusterWidth > 0
      ? clusterWidth
      : DEFAULT_SPACE_CLUSTER_WIDTH
  const maxX = Math.max(...validPoints.map((pt) => pt.x)) + width
  const maxY = Math.max(...validPoints.map((pt) => pt.y)) + DEFAULT_CLUSTER_HEIGHT

  const contentWidth = Math.max(1, maxX - minX)
  const contentHeight = Math.max(1, maxY - minY)
  const horizontalMargin = viewportWidth > 96 ? 96 : viewportWidth * 0.1
  const verticalMargin = viewportHeight > 48 ? 48 : viewportHeight * 0.1
  const usableWidth = Math.max(1, viewportWidth - horizontalMargin)
  const usableHeight = Math.max(1, viewportHeight - verticalMargin)

  const rawZoom = Math.min(usableWidth / contentWidth, usableHeight / contentHeight)
  const zoom = clampCanvasZoom(Math.round(rawZoom * 1000) / 1000, 1)

  const scaledWidth = contentWidth * zoom
  const scaledHeight = contentHeight * zoom
  const offsetX = scaledWidth <= viewportWidth ? (viewportWidth - scaledWidth) / 2 : 48
  const offsetY = scaledHeight <= viewportHeight ? (viewportHeight - scaledHeight) / 2 : 24

  return {
    pan: {
      x: normalizeZero(Math.round(-minX * zoom + offsetX)),
      y: normalizeZero(Math.round(-minY * zoom + offsetY)),
    },
    zoom,
  }
}

export type StarterTemplate = {
  id: string
  title: string
  subtitle: string
  badge: string
  icon: string
  document: SpaceDocumentV3 & { seedRecords?: Record<string, Array<Record<string, unknown>>> }
}

const STARTER_PERMISSIONS = {
  owner: "shape",
  editor: "shape",
  member: "use",
  viewer: "view",
} as const

export const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: "weekend-trip-planner",
    title: "Weekend Trip Planner",
    subtitle: "Itinerary, packing checklist & trip budget",
    badge: "Personal",
    icon: "travel",
    document: {
      format: "space-mango-document",
      version: "4.0",
      spaceId: "spc_starter_weekend_trip",
      name: "Weekend Trip Planner",
      subtitle: "3-day getaway",
      headline: "Pack light, explore more",
      icon: "travel",
      theme: {
        preset: "cream",
        accent: "teal-sunrise",
        radius: "soft",
      },
      remixable: true,
      outcomes: [
        "Coordinate itinerary stops across Friday to Sunday",
        "Check off shared packing essentials and track trip costs",
      ],
      entities: {
        ent_itinerary: {
          slug: "itinerary",
          label: "Itinerary",
          fields: {
            fld_stop: { slug: "stop", type: "string", label: "Stop / Activity", required: true },
            fld_day: {
              slug: "day",
              type: "string",
              label: "Day",
              options: ["Friday", "Saturday", "Sunday"],
            },
            fld_category: {
              slug: "category",
              type: "string",
              label: "Category",
              options: ["Stay", "Food", "Activity", "Transit"],
            },
            fld_date: { slug: "date", type: "date", label: "Date" },
            fld_cost: { slug: "cost", type: "number", label: "Est. Cost ($)", minimum: 0 },
            fld_confirmed: { slug: "confirmed", type: "boolean", label: "Confirmed" },
          },
        },
        ent_packing: {
          slug: "packing",
          label: "Packing List",
          fields: {
            fld_item: { slug: "item", type: "string", label: "Item", required: true },
            fld_bag: {
              slug: "bag",
              type: "string",
              label: "Bag",
              options: ["Carry-on", "Daypack", "Toiletries"],
            },
            fld_packed: { slug: "packed", type: "boolean", label: "Packed" },
          },
        },
      },
      docs: {
        doc_trip_notes: {
          title: "Bookings & Local Notes",
          initialMarkdown:
            "## Check-in & Transit\n- Hotel check-in starts at 3:00 PM\n- Keep offline map downloaded before departure\n\n## Backup Spots\n- Corner bakery for Saturday coffee\n- Sunset lookout trail",
        },
      },
      actions: {
        act_add_stop: { kind: "record.create", entityId: "ent_itinerary", label: "Add stop" },
      },
      queries: {
        qry_stops_count: { entityId: "ent_itinerary", aggregate: "count" },
        qry_packed_count: {
          entityId: "ent_packing",
          filter: { op: "eq", fieldId: "fld_packed", value: true },
          aggregate: "count",
        },
      },
      approvalRules: [],
      aiTasks: {},
      cards: [
        {
          id: "crd_trip_itinerary",
          title: "Trip Itinerary",
          icon: "travel",
          surface: "elevated",
          minimizedTile: {
            statusText: "Weekend stops",
            statusQueryId: "qry_stops_count",
            accentTone: "tinted",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: true },
          defaultViewId: "vw_trip_schedule",
          views: [
            {
              id: "vw_trip_schedule",
              label: "Schedule",
              badgeQueryId: "qry_stops_count",
              kind: "overview",
              entityId: "ent_itinerary",
              blocks: [
                {
                  id: "blk_trip_metrics",
                  schemaVersion: 1,
                  type: "metric-row",
                  props: {
                    items: [
                      { label: "Planned Stops", queryId: "qry_stops_count", variant: "accent" },
                      { label: "Items Packed", queryId: "qry_packed_count", variant: "positive" },
                    ],
                  },
                },
                {
                  id: "blk_trip_calendar",
                  schemaVersion: 1,
                  type: "calendar",
                  props: {
                    title: "Weekend Agenda",
                    entityId: "ent_itinerary",
                    dateFieldId: "fld_date",
                    titleFieldId: "fld_stop",
                    statusFieldId: "fld_day",
                    mode: "agenda",
                  },
                },
                {
                  id: "blk_trip_table",
                  schemaVersion: 1,
                  type: "table",
                  props: {
                    title: "All Stops & Budget",
                    entityId: "ent_itinerary",
                    fieldIds: ["fld_stop", "fld_day", "fld_category", "fld_cost", "fld_confirmed"],
                    rowActions: ["edit", "delete"],
                    density: "compact",
                  },
                },
              ],
            },
            {
              id: "vw_trip_notes",
              label: "Notes",
              kind: "doc",
              docId: "doc_trip_notes",
              blocks: [
                {
                  id: "blk_trip_doc",
                  schemaVersion: 1,
                  type: "living-doc",
                  props: {
                    docId: "doc_trip_notes",
                    title: "Bookings & Local Notes",
                  },
                },
              ],
            },
          ],
        },
        {
          id: "crd_trip_packing",
          title: "Packing & Budget",
          icon: "groceries",
          surface: "default",
          minimizedTile: {
            statusText: "Packed items",
            statusQueryId: "qry_packed_count",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: true },
          defaultViewId: "vw_packing_list",
          views: [
            {
              id: "vw_packing_list",
              label: "Packing",
              badgeQueryId: "qry_packed_count",
              kind: "list",
              entityId: "ent_packing",
              blocks: [
                {
                  id: "blk_packing_checklist",
                  schemaVersion: 1,
                  type: "checklist",
                  props: {
                    title: "Essentials Checklist",
                    entityId: "ent_packing",
                    fieldId: "fld_packed",
                    items: [
                      { id: "chk_1", label: "Chargers & power bank", checked: true },
                      { id: "chk_2", label: "Comfortable walking shoes", checked: false },
                      { id: "chk_3", label: "Sunscreen & sunglasses", checked: false },
                    ],
                  },
                },
                {
                  id: "blk_trip_budget_chart",
                  schemaVersion: 1,
                  type: "chart",
                  props: {
                    title: "Spend by Category",
                    chartType: "bar",
                    entityId: "ent_itinerary",
                    xFieldId: "fld_category",
                    yFieldId: "fld_cost",
                    aggregate: "sum",
                  },
                },
              ],
            },
          ],
        },
      ],
      seedRecords: {
        ent_itinerary: [
          {
            fld_stop: "Check in at Harbor Loft",
            fld_day: "Friday",
            fld_category: "Stay",
            fld_date: "2026-12-04",
            fld_cost: 240,
            fld_confirmed: true,
          },
          {
            fld_stop: "Coastal Bike Loop",
            fld_day: "Saturday",
            fld_category: "Activity",
            fld_date: "2026-12-05",
            fld_cost: 45,
            fld_confirmed: true,
          },
          {
            fld_stop: "Harbor Market Dinner",
            fld_day: "Saturday",
            fld_category: "Food",
            fld_date: "2026-12-05",
            fld_cost: 75,
            fld_confirmed: false,
          },
        ],
        ent_packing: [
          { fld_item: "Chargers & power bank", fld_bag: "Daypack", fld_packed: true },
          { fld_item: "Comfortable walking shoes", fld_bag: "Carry-on", fld_packed: false },
          { fld_item: "Sunscreen & sunglasses", fld_bag: "Toiletries", fld_packed: false },
        ],
      },
    },
  },
  {
    id: "daily-fitness-habit-log",
    title: "Daily Fitness & Habit Log",
    subtitle: "Streaks, 1-tap workout log & progress",
    badge: "Personal",
    icon: "fitness",
    document: {
      format: "space-mango-document",
      version: "4.0",
      spaceId: "spc_starter_fitness_habits",
      name: "Daily Fitness & Habit Log",
      subtitle: "Consistency over intensity",
      headline: "Show up every day",
      icon: "fitness",
      theme: {
        preset: "cream",
        accent: "mango",
        radius: "soft",
      },
      remixable: true,
      outcomes: [
        "Log workouts in one tap and protect your active streak",
        "Track daily hydration, mobility, and movement goals",
      ],
      entities: {
        ent_workouts: {
          slug: "workouts",
          label: "Workouts",
          fields: {
            fld_activity: { slug: "activity", type: "string", label: "Activity", required: true },
            fld_type: {
              slug: "type",
              type: "string",
              label: "Type",
              options: ["Run", "Strength", "Yoga", "Walk"],
            },
            fld_minutes: { slug: "minutes", type: "number", label: "Minutes", minimum: 1 },
            fld_date: { slug: "date", type: "date", label: "Date" },
          },
        },
        ent_habits: {
          slug: "habits",
          label: "Daily Habits",
          fields: {
            fld_habit: { slug: "habit", type: "string", label: "Habit", required: true },
            fld_done: { slug: "done", type: "boolean", label: "Done Today" },
          },
        },
      },
      docs: {},
      actions: {
        act_log_workout: { kind: "record.create", entityId: "ent_workouts", label: "Log workout" },
      },
      queries: {
        qry_workouts_count: { entityId: "ent_workouts", aggregate: "count" },
        qry_habits_done: {
          entityId: "ent_habits",
          filter: { op: "eq", fieldId: "fld_done", value: true },
          aggregate: "count",
        },
      },
      approvalRules: [],
      aiTasks: {},
      cards: [
        {
          id: "crd_fitness_habits",
          title: "Today's Habits",
          icon: "fitness",
          surface: "elevated",
          minimizedTile: {
            statusText: "Habits completed",
            statusQueryId: "qry_habits_done",
            accentTone: "tinted",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: true },
          defaultViewId: "vw_habits_today",
          views: [
            {
              id: "vw_habits_today",
              label: "Today",
              badgeQueryId: "qry_habits_done",
              kind: "overview",
              entityId: "ent_habits",
              blocks: [
                {
                  id: "blk_fitness_streak",
                  schemaVersion: 1,
                  type: "streak-badge",
                  props: {
                    title: "Active Streak",
                    label: "Workout Streak",
                    entityId: "ent_workouts",
                    dateFieldId: "fld_date",
                    targetDays: 7,
                    unit: "days",
                  },
                },
                {
                  id: "blk_habits_progress",
                  schemaVersion: 1,
                  type: "progress-bar",
                  props: {
                    title: "Daily Habit Target",
                    label: "Habits Completed",
                    queryId: "qry_habits_done",
                    targetValue: 4,
                    unit: "habits",
                    variant: "positive",
                  },
                },
                {
                  id: "blk_workout_quicklog",
                  schemaVersion: 1,
                  type: "quick-log",
                  props: {
                    title: "1-Tap Workout Log",
                    entityId: "ent_workouts",
                    fieldIds: ["fld_activity", "fld_type", "fld_minutes", "fld_date"],
                    buttonLabel: "Log 30m Session",
                    defaultValues: {
                      fld_activity: "Morning Run",
                      fld_type: "Run",
                      fld_minutes: 30,
                      fld_date: "2026-12-03",
                    },
                  },
                },
                {
                  id: "blk_habits_checklist",
                  schemaVersion: 1,
                  type: "checklist",
                  props: {
                    title: "Daily Non-Negotiables",
                    entityId: "ent_habits",
                    fieldId: "fld_done",
                    items: [
                      { id: "hab_1", label: "2L Water", checked: true },
                      { id: "hab_2", label: "10m Mobility Stretch", checked: false },
                      { id: "hab_3", label: "8,000+ Steps", checked: false },
                    ],
                  },
                },
              ],
            },
          ],
        },
        {
          id: "crd_workout_history",
          title: "Workout Log & Trends",
          icon: "analytics",
          surface: "default",
          minimizedTile: {
            statusText: "Sessions logged",
            statusQueryId: "qry_workouts_count",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: false },
          defaultViewId: "vw_workout_trends",
          views: [
            {
              id: "vw_workout_trends",
              label: "Trends",
              badgeQueryId: "qry_workouts_count",
              kind: "overview",
              entityId: "ent_workouts",
              blocks: [
                {
                  id: "blk_workout_chart",
                  schemaVersion: 1,
                  type: "chart",
                  props: {
                    title: "Minutes by Activity Type",
                    chartType: "bar",
                    entityId: "ent_workouts",
                    xFieldId: "fld_type",
                    yFieldId: "fld_minutes",
                    aggregate: "sum",
                  },
                },
                {
                  id: "blk_workout_table",
                  schemaVersion: 1,
                  type: "table",
                  props: {
                    title: "Recent Sessions",
                    entityId: "ent_workouts",
                    fieldIds: ["fld_activity", "fld_type", "fld_minutes", "fld_date"],
                    rowActions: ["edit", "delete"],
                    density: "compact",
                  },
                },
              ],
            },
          ],
        },
      ],
      seedRecords: {
        ent_workouts: [
          { fld_activity: "5K Tempo Run", fld_type: "Run", fld_minutes: 28, fld_date: "2026-12-01" },
          { fld_activity: "Upper Body Kettlebell", fld_type: "Strength", fld_minutes: 40, fld_date: "2026-12-02" },
          { fld_activity: "Evening Flow", fld_type: "Yoga", fld_minutes: 25, fld_date: "2026-12-03" },
        ],
        ent_habits: [
          { fld_habit: "2L Water", fld_done: true },
          { fld_habit: "10m Mobility Stretch", fld_done: false },
          { fld_habit: "8,000+ Steps", fld_done: false },
          { fld_habit: "Sleep 7.5h+", fld_done: true },
        ],
      },
    },
  },
  {
    id: "team-launch-sprint",
    title: "Team Launch Sprint",
    subtitle: "Kanban board, launch brief & Go/No-Go poll",
    badge: "Team",
    icon: "projects",
    document: {
      format: "space-mango-document",
      version: "4.0",
      spaceId: "spc_starter_team_launch",
      name: "Team Launch Sprint",
      subtitle: "Release readiness",
      headline: "Ship with confidence",
      icon: "projects",
      theme: {
        preset: "cream",
        accent: "teal-sunrise",
        radius: "soft",
      },
      remixable: true,
      outcomes: [
        "Track launch deliverables from Backlog to Shipped",
        "Align the team on Go/No-Go readiness and release notes",
      ],
      entities: {
        ent_tasks: {
          slug: "sprint_tasks",
          label: "Sprint Tasks",
          fields: {
            fld_task: { slug: "task", type: "string", label: "Deliverable", required: true },
            fld_status: {
              slug: "status",
              type: "string",
              label: "Status",
              options: ["Backlog", "In Progress", "Review", "Shipped"],
            },
            fld_priority: {
              slug: "priority",
              type: "string",
              label: "Priority",
              options: ["P0", "P1", "P2"],
            },
            fld_owner: { slug: "owner", type: "string", label: "Owner" },
            fld_due: { slug: "due", type: "date", label: "Target Date" },
          },
        },
      },
      docs: {
        doc_launch_brief: {
          title: "Launch Readiness Brief",
          initialMarkdown:
            "## Launch Scope\n- Core onboarding flow verified on mobile & desktop\n- Telemetry & error alerts active\n\n## Rollback Plan\n- Feature flag toggle ready in production config",
        },
      },
      actions: {
        act_add_deliverable: {
          kind: "record.create",
          entityId: "ent_tasks",
          label: "Add deliverable",
        },
      },
      queries: {
        qry_total_tasks: { entityId: "ent_tasks", aggregate: "count" },
        qry_shipped_tasks: {
          entityId: "ent_tasks",
          filter: { op: "eq", fieldId: "fld_status", value: "Shipped" },
          aggregate: "count",
        },
      },
      approvalRules: [],
      aiTasks: {},
      cards: [
        {
          id: "crd_sprint_board",
          title: "Sprint Board",
          icon: "projects",
          surface: "elevated",
          minimizedTile: {
            statusText: "Launch deliverables",
            statusQueryId: "qry_total_tasks",
            accentTone: "tinted",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: true },
          defaultViewId: "vw_sprint_kanban",
          views: [
            {
              id: "vw_sprint_kanban",
              label: "Board",
              badgeQueryId: "qry_total_tasks",
              kind: "board",
              entityId: "ent_tasks",
              blocks: [
                {
                  id: "blk_sprint_metrics",
                  schemaVersion: 1,
                  type: "metric-row",
                  props: {
                    items: [
                      { label: "Total Deliverables", queryId: "qry_total_tasks", variant: "accent" },
                      { label: "Shipped", queryId: "qry_shipped_tasks", variant: "positive" },
                    ],
                  },
                },
                {
                  id: "blk_sprint_kanban",
                  schemaVersion: 1,
                  type: "kanban",
                  props: {
                    title: "Launch Pipeline",
                    entityId: "ent_tasks",
                    groupByFieldId: "fld_status",
                    titleFieldId: "fld_task",
                    fieldIds: ["fld_owner", "fld_priority", "fld_due"],
                  },
                },
              ],
            },
            {
              id: "vw_sprint_table",
              label: "Table",
              kind: "list",
              entityId: "ent_tasks",
              blocks: [
                {
                  id: "blk_sprint_table",
                  schemaVersion: 1,
                  type: "table",
                  props: {
                    title: "All Launch Tasks",
                    entityId: "ent_tasks",
                    fieldIds: ["fld_task", "fld_status", "fld_priority", "fld_owner", "fld_due"],
                    rowActions: ["edit", "delete"],
                    density: "compact",
                  },
                },
              ],
            },
          ],
        },
        {
          id: "crd_launch_brief",
          title: "Launch Brief & Poll",
          icon: "notes",
          surface: "default",
          minimizedTile: {
            statusText: "Shipped items",
            statusQueryId: "qry_shipped_tasks",
          },
          schemaVersion: 1,
          permissions: { ...STARTER_PERMISSIONS },
          social: { reactionsEnabled: true, celebrateMilestones: true },
          defaultViewId: "vw_launch_doc",
          views: [
            {
              id: "vw_launch_doc",
              label: "Brief",
              kind: "doc",
              docId: "doc_launch_brief",
              blocks: [
                {
                  id: "blk_launch_doc",
                  schemaVersion: 1,
                  type: "living-doc",
                  props: {
                    docId: "doc_launch_brief",
                    title: "Launch Readiness Brief",
                  },
                },
              ],
            },
            {
              id: "vw_launch_poll",
              label: "Go / No-Go",
              kind: "overview",
              blocks: [
                {
                  id: "blk_launch_poll",
                  schemaVersion: 1,
                  type: "poll",
                  props: {
                    title: "Release Readiness Check",
                    question: "Are we Go for Friday launch?",
                    options: ["Go — Ship it", "Go with minor follow-ups", "Hold — Needs blocker fix"],
                  },
                },
              ],
            },
          ],
        },
      ],
      seedRecords: {
        ent_tasks: [
          {
            fld_task: "Finalize mobile responsive QA",
            fld_status: "In Progress",
            fld_priority: "P0",
            fld_owner: "Maya",
            fld_due: "2026-12-04",
          },
          {
            fld_task: "Publish changelog & help center",
            fld_status: "Review",
            fld_priority: "P1",
            fld_owner: "Devon",
            fld_due: "2026-12-05",
          },
          {
            fld_task: "Verify production smoke tests",
            fld_status: "Shipped",
            fld_priority: "P0",
            fld_owner: "Priya",
            fld_due: "2026-12-03",
          },
        ],
      },
    },
  },
]

export function getStarterTemplateById(templateId: string): StarterTemplate | null {
  return STARTER_TEMPLATES.find((t) => t.id === templateId) ?? null
}

export const STARTER_IDEAS = [
  "Weekly meal plan and grocery list",
  "Daily store stock and supplier orders",
  "Weekend trip budget and packing checklist",
]

const BUNDLED_APP_ICONS = new Set([
  "accommodation", "ai-agent", "analytics", "animal-care", "api", "art", "audio", "automation",
  "baking", "beach", "booking", "bookmarks", "browser", "camping", "celebrations", "childcare",
  "cleaning", "cloud-storage", "coding", "coffee", "collaboration", "commerce", "contacts",
  "cooking", "crafts", "crm", "cycling", "dashboard", "database", "decor", "design", "dining",
  "documents", "email", "family", "feedback", "files", "finance", "fitness", "flights",
  "food-delivery", "forms", "gallery", "games", "gardening", "gifting", "groceries", "hiking",
  "home", "hydration", "integrations", "invoicing", "knowledge-base", "laundry", "learning",
  "marketing", "meal-planning", "meditation", "meetings", "messaging", "monitoring", "movies",
  "moving", "music", "navigation", "notes", "notifications", "nutrition", "outdoors", "passwords",
  "payments", "personal-budgeting", "personal-care", "pets", "photography", "presentations",
  "projects", "publishing", "reading", "recipes", "repairs", "research", "road-trips", "sales",
  "scheduling", "security", "settings", "sleep", "sports", "spreadsheet", "support", "swimming",
  "tasks", "terminal", "time-tracking", "travel", "video", "walking", "wellness", "yoga",
])

const APP_ICON_ALIASES: Record<string, string> = {
  "palm-tree": "beach",
  "wallet": "personal-budgeting",
  "file-text": "notes",
  "sparkles": "home",
  "utensils": "dining",
  "package": "commerce",
  "calendar": "scheduling",
  "check-square": "tasks",
}

export function resolveAppIconSrc(
  primarySlug?: string | null,
  secondarySlug?: string | null,
  fallbackSrc = "/brand/space-mango-orbit.png",
): string {
  for (const raw of [primarySlug, secondarySlug]) {
    if (!raw || typeof raw !== "string") continue
    const slug = raw.trim().toLowerCase()
    if (!slug || slug === "mango") continue
    const resolved = APP_ICON_ALIASES[slug] ?? slug
    if (BUNDLED_APP_ICONS.has(resolved)) {
      return `/assets/app-icons/${resolved}.svg`
    }
  }
  return fallbackSrc
}

export function detectShareToken(propToken?: string): string {
  if (propToken) return propToken
  if (typeof window === "undefined") return ""
  const match = /^\/s\/([a-zA-Z0-9_-]+)/.exec(window.location.pathname)
  if (match) return match[1]
  return new URLSearchParams(window.location.search).get("share") ?? ""
}

export function cardAccessForRole(card: CardSpec, role: SpaceRole): CardAccessLevel {
  return card.permissions[role] ?? "none"
}

export function canWriteAccess(access: CardAccessLevel): boolean {
  return access === "use" || access === "shape"
}

export function canShapeRole(role: SpaceRole | undefined): boolean {
  return role === "owner" || role === "editor"
}

export function roleLabel(role: SpaceRole): string {
  if (role === "owner") return "Owner"
  if (role === "editor") return "Co-editor"
  if (role === "member") return "Team member"
  return "Viewer"
}

export function accessLabel(level: CardAccessLevel): string {
  if (level === "shape") return "Can edit layout"
  if (level === "use") return "Can use"
  if (level === "view") return "Can view"
  return "Hidden"
}

export function makeLocalId(prefix: string): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export function isRetryableMessageStatus(status: NebulaMessage["status"]): boolean {
  return status === "cancelled" || status === "failed" || status === "error"
}

export function isStreamingMessageStatus(status: NebulaMessage["status"]): boolean {
  return status === "streaming" || status === "in_progress"
}

export function upsertBlockInList(
  blocks: NebulaMessageBlock[] | undefined,
  incoming: NebulaMessageBlock,
): NebulaMessageBlock[] {
  const list = Array.isArray(blocks) ? blocks : []
  const idx = list.findIndex((b) => b.id === incoming.id)
  if (idx >= 0) {
    return list.map((b, i) => (i === idx ? incoming : b))
  }
  return [...list, incoming]
}

export function mergeEmittedBlocks(
  base: NebulaMessageBlock[] | undefined,
  emitted: NebulaMessageBlock[] | undefined,
): NebulaMessageBlock[] | undefined {
  if (!emitted || emitted.length === 0) return base
  let next = Array.isArray(base) ? [...base] : []
  for (const blk of emitted) {
    next = upsertBlockInList(next, blk)
  }
  return next
}

export function syncStreamingTextIntoBlocks(
  blocks: NebulaMessageBlock[] | undefined,
  fullText: string,
  textBlockId: string,
): NebulaMessageBlock[] | undefined {
  if (!blocks || blocks.length === 0) return blocks
  if (!fullText) return blocks
  const idx = blocks.findIndex((b) => b.type === "text")
  if (idx >= 0) {
    return blocks.map((b, i) => (i === idx ? { ...b, text: fullText } : b))
  }
  return [{ id: textBlockId, type: "text", text: fullText }, ...blocks]
}
