import { useMemo, useState } from "react"
import { flexRender, type SortingState } from "@tanstack/react-table"
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useLegacyTable,
  type LegacyColumnDef,
} from "@tanstack/react-table/legacy"
import { ArrowDown, ArrowUp, ArrowUpDown, Download, List, Plus, QrCode, Search, Table2 } from "lucide-react"
import type { SpaceBlockFor } from "@space-mango/spec"
import type { SpaceRecord } from "../../desk/ui-types"
import { RichFieldInput } from "../shared/FieldInputs"
import {
  applyRequiredRecordDefaults,
  applyViewFilter,
  canWriteAccess,
  formatCellValue,
  resolveRecordFieldValue,
} from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"
import { BarcodeScannerModal } from "../shared/BarcodeScannerModal"
import { TableRow } from "./TableRow"

export default function TableBlock({
  block,
  document,
  access,
  effectiveReadOnly,
  recordsByEntity,
  resolvedViewFilter,
  onCreateRecord,
  onUpdateRecord,
  onDeleteRecord,
  onOpenDetailView,
  openRowDetail,
  onExportCsv,
  onRecordCreated,
  onOpenAddRecord,
}: BlockComponentProps<SpaceBlockFor<"table">>) {
  const entity = document.entities[block.props.entityId]
  const rawRecords = useMemo(() => {
    const active = (recordsByEntity[block.props.entityId] ?? []).filter((r) => !r.archived)
    return applyViewFilter(active, resolvedViewFilter, entity)
  }, [recordsByEntity, block.props.entityId, resolvedViewFilter, entity])

  const [search, setSearch] = useState("")
  const [sorting, setSorting] = useState<SortingState>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState<Record<string, unknown>>({})
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)
  const [rowError, setRowError] = useState("")
  const [busyRowId, setBusyRowId] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const [density, setDensity] = useState<"comfortable" | "compact">(
    block.props.density === "compact" ? "compact" : "comfortable",
  )
  const [listMode, setListMode] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const [addingInline, setAddingInline] = useState(false)
  const [addDraft, setAddDraft] = useState<Record<string, unknown>>({})
  const [savingInline, setSavingInline] = useState(false)
  const mobileFallbackEnabled = block.props.mobileListFallback !== false

  const pageSize = block.props.pageSize ?? 25
  const writable = canWriteAccess(access, effectiveReadOnly)
  const actions = block.props.rowActions ?? ["edit", "delete", "open_detail"]
  const allowEdit = writable && actions.includes("edit")
  const allowDelete = writable && actions.includes("delete")
  const allowRowDetail = actions.includes("open_detail") || !block.props.detailViewId
  const detailViewId = block.props.detailViewId

  const resolvedFieldIds = useMemo(() => {
    if (!entity) return []
    if (Array.isArray(block.props.fieldIds) && block.props.fieldIds.length > 0) {
      return block.props.fieldIds.filter((fid) => Boolean(entity.fields[fid]))
    }
    return Object.keys(entity.fields ?? {})
  }, [entity, block.props.fieldIds])

  const columns = useMemo<LegacyColumnDef<SpaceRecord>[]>(() => {
    if (!entity) return []
    return resolvedFieldIds.map((fid) => {
      const field = entity.fields[fid]
      return {
        id: fid,
        header: field.label,
        accessorFn: (row) => resolveRecordFieldValue(row, fid, entity) ?? "",
      }
    })
  }, [entity, resolvedFieldIds])

  const table = useLegacyTable({
    data: rawRecords,
    columns,
    state: {
      sorting,
      globalFilter: search,
    },
    initialState: {
      pagination: { pageIndex: 0, pageSize },
    },
    onSortingChange: setSorting,
    onGlobalFilterChange: setSearch,
    globalFilterFn: (row, _columnId, filterValue) => {
      const q = String(filterValue || "").trim().toLowerCase()
      if (!q) return true
      return (
        resolvedFieldIds.some((fid) => {
          const val = resolveRecordFieldValue(row.original, fid, entity)
          const text = Array.isArray(val) ? val.join(" ") : String(val ?? "")
          return text.toLowerCase().includes(q)
        }) || String(row.original.updatedByName ?? "").toLowerCase().includes(q)
      )
    },
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
  })

  if (!entity) {
    return (
      <div className="v3-block-empty" role="status">
        Table data is not configured yet
      </div>
    )
  }

  function beginInlineEdit(record: SpaceRecord) {
    setEditingId(record.id)
    setConfirmDeleteId(null)
    setRowError("")
    const initial: Record<string, unknown> = {}
    for (const fid of resolvedFieldIds) {
      if (entity?.fields[fid]?.formula) continue
      initial[fid] = record.values[fid] ?? ""
    }
    setEditDraft(initial)
  }

  function openInlineAdd() {
    if (!writable || !entity) return
    if (onOpenAddRecord) {
      onOpenAddRecord(block.props.entityId)
      return
    }
    setRowError("")
    const defaults: Record<string, unknown> = {}
    for (const fid of resolvedFieldIds) {
      const f = entity.fields[fid]
      if (!f || f.formula) continue
      if (f.defaultValue !== undefined) defaults[fid] = f.defaultValue
      else if (f.options && f.options.length > 0 && f.type !== "tags") defaults[fid] = f.options[0]
      else if (f.type === "boolean") defaults[fid] = false
      else defaults[fid] = ""
    }
    setAddDraft(defaults)
    setAddingInline(true)
  }

  async function saveInlineAdd() {
    if (!writable || !entity || savingInline) return
    setSavingInline(true)
    setRowError("")
    try {
      const editableDraft: Record<string, unknown> = {}
      for (const fid of resolvedFieldIds) {
        const f = entity.fields[fid]
        if (!f || f.formula) continue
        const val = addDraft[fid]
        if (val !== "" && val !== undefined) {
          editableDraft[fid] =
            (f.type === "number" || f.type === "currency" || f.type === "progress" || f.type === "rating") &&
            typeof val === "string"
              ? Number(val)
              : val
        }
      }
      const payload = applyRequiredRecordDefaults(entity, editableDraft, entity.label || "Entry", 0)
      const res = await onCreateRecord(block.props.entityId, payload)
      setAddingInline(false)
      setAddDraft({})
      if (res.status === "awaiting_approval" && res.message) {
        setRowError(res.message)
      } else {
        onRecordCreated?.()
      }
    } catch (error) {
      setRowError(error instanceof Error ? error.message : "Could not add entry.")
    } finally {
      setSavingInline(false)
    }
  }

  async function saveInlineEdit(record: SpaceRecord) {
    setBusyRowId(record.id)
    setRowError("")
    try {
      const res = await onUpdateRecord(block.props.entityId, record.id, editDraft)
      setEditingId(null)
      if (res.status === "awaiting_approval" && res.message) {
        setRowError(res.message)
      }
    } catch (error) {
      setRowError(error instanceof Error ? error.message : "Could not update row.")
    } finally {
      setBusyRowId(null)
    }
  }

  async function confirmDelete(recordId: string) {
    setBusyRowId(recordId)
    setRowError("")
    try {
      await onDeleteRecord(block.props.entityId, recordId)
      setConfirmDeleteId(null)
    } catch (error) {
      setRowError(error instanceof Error ? error.message : "Could not remove item.")
    } finally {
      setBusyRowId(null)
    }
  }

  async function handleExport() {
    setExporting(true)
    try {
      await onExportCsv(block.props.entityId)
    } catch (error) {
      setRowError(error instanceof Error ? error.message : "Export failed.")
    } finally {
      setExporting(false)
    }
  }

  function handleOpenRow(record: SpaceRecord) {
    if (allowRowDetail) {
      openRowDetail(block.props.entityId, record)
    } else if (detailViewId) {
      onOpenDetailView(detailViewId, record)
    }
  }

  const pagedRows = table.getRowModel().rows
  const filteredLength = table.getFilteredRowModel().rows.length
  const pageCount = Math.max(1, table.getPageCount())
  const pageIndex = table.getState().pagination.pageIndex

  return (
    <div className="v3-table-block">
      <div className="v3-table-toolbar">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        <div className="v3-table-controls">
          <label className="v3-search-box">
            <Search size={16} strokeWidth={1.5} aria-hidden="true" />
            <span className="v3-sr-only">Search {entity.label}</span>
            <input
              type="search"
              className="v3-search-input"
              placeholder={`Search ${entity.label.toLowerCase()}`}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                table.setPageIndex(0)
              }}
            />
          </label>
            <button
              type="button"
              className="v3-btn v3-btn--ghost"
              title="Toggle compact density"
              onClick={() => setDensity((d) => (d === "compact" ? "comfortable" : "compact"))}
            >
              <span>{density === "compact" ? "Compact" : "Standard"}</span>
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--ghost"
              title={listMode ? "Switch to table view" : "Switch to list view"}
              onClick={() => setListMode((prev) => !prev)}
            >
              {listMode ? <Table2 size={16} strokeWidth={1.5} aria-hidden="true" /> : <List size={16} strokeWidth={1.5} aria-hidden="true" />}
              <span className="hidden sm:inline">{listMode ? "Table" : "List"}</span>
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--ghost"
              title="Scan barcode or QR code"
              onClick={() => setScannerOpen(true)}
            >
              <QrCode size={16} strokeWidth={1.5} aria-hidden="true" />
              <span className="hidden sm:inline">Scan</span>
            </button>
            <button
              type="button"
              className="v3-btn v3-btn--ghost"
              onClick={handleExport}
              disabled={exporting || rawRecords.length === 0}
            >
              <Download size={16} strokeWidth={1.5} aria-hidden="true" />
              <span>{exporting ? "Exporting" : "CSV"}</span>
            </button>
        </div>
      </div>

      {rowError && (
        <div className="v3-inline-feedback v3-inline-feedback--error" role="alert">
          {rowError}
        </div>
      )}

      {rawRecords.length === 0 ? (
        addingInline ? (
          <form
            className="rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-4"
            onSubmit={(e) => {
              e.preventDefault()
              void saveInlineAdd()
            }}
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <strong className="text-sm font-semibold text-[var(--sm-ink)]">
                New {entity.label}
              </strong>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              {resolvedFieldIds.map((fid) => {
                const field = entity.fields[fid]
                if (!field || field.formula) return null
                return (
                  <label key={fid} className="flex flex-col gap-1 text-xs font-medium text-[var(--sm-ink)]">
                    <span>
                      {field.label}
                      {field.required ? " *" : ""}
                    </span>
                    <RichFieldInput
                      field={field}
                      value={addDraft[fid]}
                      disabled={savingInline}
                      compact
                      onChange={(nextVal) =>
                        setAddDraft((prev) => ({ ...prev, [fid]: nextVal }))
                      }
                    />
                  </label>
                )
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <button
                type="submit"
                disabled={savingInline}
                className="v3-btn v3-btn--primary"
              >
                {savingInline ? "Saving" : "Save entry"}
              </button>
              <button
                type="button"
                disabled={savingInline}
                className="v3-btn v3-btn--ghost"
                onClick={() => setAddingInline(false)}
              >
                Cancel
              </button>
            </div>
          </form>
        ) : (
          <div className="v3-table-empty" role="status">
            <p>No {entity.label.toLowerCase()} recorded yet</p>
            {writable ? (
              <button
                type="button"
                className="v3-btn v3-btn--primary mt-2"
                onClick={openInlineAdd}
              >
                <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
                <span>Add first entry</span>
              </button>
            ) : (
              <span>Entries will appear here once added</span>
            )}
          </div>
        )
      ) : filteredLength === 0 ? (
        <div className="v3-table-empty" role="status">
          <p>No matching {entity.label.toLowerCase()}</p>
          <button type="button" className="v3-btn v3-btn--ghost" onClick={() => setSearch("")}>
            Clear search
          </button>
        </div>
      ) : (
        <>
          {/* Responsive single-column interactive list fallback at narrow widths or when List mode is selected (#6) */}
          {(listMode || mobileFallbackEnabled) && (
            <ul
              className={`divide-y divide-[var(--sm-border)] rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface)] ${
                listMode ? "block" : "block sm:hidden"
              }`}
              role="list"
              aria-label={`${entity.label} list`}
            >
              {pagedRows.map((row) => {
                const record = row.original
                const primaryFid = resolvedFieldIds[0]
                const primaryLabel = primaryFid
                  ? formatCellValue(
                      resolveRecordFieldValue(record, primaryFid, entity),
                      entity.fields[primaryFid],
                    )
                  : record.id
                const secondaryPairs = resolvedFieldIds.slice(1, 3).map((fid) => ({
                  label: entity.fields[fid]?.label ?? fid,
                  value: formatCellValue(
                    resolveRecordFieldValue(record, fid, entity),
                    entity.fields[fid],
                  ),
                }))
                return (
                  <li key={record.id}>
                    <button
                      type="button"
                      onClick={() => handleOpenRow(record)}
                      className={`flex w-full flex-col gap-1 text-left hover:bg-[var(--sm-surface-subtle)] focus-visible:bg-[var(--sm-surface-tinted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--v3-focus)] ${
                        density === "compact" ? "px-3 py-2" : "px-4 py-3"
                      }`}
                    >
                      <span className="truncate text-sm font-medium text-[var(--sm-ink)]">{primaryLabel}</span>
                      {secondaryPairs.length > 0 && (
                        <span className="truncate text-xs text-[var(--sm-ink-muted)]">
                          {secondaryPairs.map((p) => `${p.label}: ${p.value}`).join(" · ")}
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}

          {!listMode && (
            <div className={`v3-table-scroll ${mobileFallbackEnabled ? "hidden sm:block" : "block"}`}>
              <table className={`v3-table ${density === "compact" ? "text-xs [&_td]:py-1 [&_th]:py-2" : ""}`}>
                <thead>
                  {table.getHeaderGroups().map((headerGroup) => (
                    <tr key={headerGroup.id}>
                      {headerGroup.headers.map((header) => {
                        const sorted = header.column.getIsSorted()
                        return (
                          <th
                            key={header.id}
                            scope="col"
                            aria-sort={sorted === "asc" ? "ascending" : sorted === "desc" ? "descending" : "none"}
                          >
                            <button
                              type="button"
                              className="v3-sort-btn"
                              onClick={header.column.getToggleSortingHandler()}
                            >
                              <span>{flexRender(header.column.columnDef.header, header.getContext())}</span>
                              {sorted === "asc" ? (
                                <ArrowUp size={16} strokeWidth={1.5} aria-hidden="true" />
                              ) : sorted === "desc" ? (
                                <ArrowDown size={16} strokeWidth={1.5} aria-hidden="true" />
                              ) : (
                                <ArrowUpDown size={16} strokeWidth={1.5} aria-hidden="true" />
                              )}
                            </button>
                          </th>
                        )
                      })}
                      {block.props.showAttribution && <th scope="col">Updated by</th>}
                      <th scope="col" className="v3-table-actions-col">
                        Actions
                      </th>
                    </tr>
                  ))}
                </thead>
                <tbody>
                  {pagedRows.map((row) => {
                    const record = row.original
                    return (
                      <TableRow
                        key={record.id}
                        record={record}
                        entity={entity}
                        entityId={block.props.entityId}
                        fieldIds={resolvedFieldIds}
                        showAttribution={block.props.showAttribution}
                        isEditing={editingId === record.id}
                        isDeleting={confirmDeleteId === record.id}
                        isBusy={busyRowId === record.id}
                        editDraft={editDraft}
                        setEditDraft={setEditDraft}
                        allowEdit={allowEdit}
                        allowDelete={allowDelete}
                        allowRowDetail={allowRowDetail}
                        detailViewId={detailViewId}
                        onOpenRow={handleOpenRow}
                        onOpenRowDetail={openRowDetail}
                        onBeginEdit={beginInlineEdit}
                        onSaveEdit={(rec) => void saveInlineEdit(rec)}
                        onCancelEdit={() => setEditingId(null)}
                        onRequestDelete={setConfirmDeleteId}
                        onConfirmDelete={(id) => void confirmDelete(id)}
                        onCancelDelete={() => setConfirmDeleteId(null)}
                        onUpdateRecord={onUpdateRecord}
                      />
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {pageCount > 1 && (
        <div className="v3-pagination">
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={!table.getCanPreviousPage()}
            onClick={() => table.previousPage()}
          >
            Previous
          </button>
          <span className="v3-pagination-meta tabular-nums">
            Page {pageIndex + 1} of {pageCount}
          </span>
          <button
            type="button"
            className="v3-btn v3-btn--ghost-xs"
            disabled={!table.getCanNextPage()}
            onClick={() => table.nextPage()}
          >
            Next
          </button>
        </div>
      )}
      <BarcodeScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onCodeDetected={(code) => {
          setSearch(code)
          table.setPageIndex(0)
        }}
      />
    </div>
  )
}
