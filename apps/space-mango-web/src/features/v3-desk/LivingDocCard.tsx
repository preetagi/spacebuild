import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react"
import { mergeAttributes, Node } from "@tiptap/core"
import Placeholder from "@tiptap/extension-placeholder"
import TaskItem from "@tiptap/extension-task-item"
import TaskList from "@tiptap/extension-task-list"
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import {
  Check,
  CheckSquare,
  FileText,
  Heading2,
  Layers,
  ListPlus,
  LoaderCircle,
  Lock,
} from "lucide-react"
import { getDoc, saveDoc } from "./api"
import { track } from "../../lib/track"
import { BlockNode } from "./blocks/BlockNode"
import {
  buildDefaultEmbedBlock,
  DOC_EMBED_MENU_ITEMS,
  getEmbedDisplayLabel,
  resolveLegacySpaceEmbedBlock,
} from "./blocks/living-doc/embedCatalog"
import type {
  BlockType,
  CardAccess as CardAccessLevel,
  SpaceBlock,
  SpaceBlockFor,
  SpaceDocumentV3,
} from "@space-mango/spec"
import type {
  QueryResult,
  ReactionSummary,
  SpaceDocRecord,
  SpaceRecord,
} from "./desk/ui-types"

type SpaceEmbedBlockSpec = SpaceBlockFor<"space-embed">

export type LivingDocCardProps = {
  spaceId: string
  docId: string
  initialTitle?: string
  access: CardAccessLevel
  document: SpaceDocumentV3
  recordsByEntity: Record<string, SpaceRecord[]>
  queries: Record<string, QueryResult>
  reactions?: ReactionSummary
  selectedRecord: SpaceRecord | null
  onSelectRecord: (record: SpaceRecord | null) => void
  onCreateRecord: (
    entityId: string,
    values: Record<string, unknown>,
  ) => Promise<{ status: "saved" | "committed" | "awaiting_approval" | "archived"; message?: string }>
  onUpdateRecord: (
    entityId: string,
    recordId: string,
    values: Record<string, unknown>,
  ) => Promise<{ status: "saved" | "committed" | "awaiting_approval" | "archived"; message?: string }>
  onDeleteRecord: (entityId: string, recordId: string) => Promise<void>
  onOpenDetailView: (detailViewId: string, record: SpaceRecord) => void
  onNavigateCard: (cardId: string, viewId?: string) => void
  onExportCsv: (entityId: string) => Promise<void>
  onRunAiTask: (taskId: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>
  onToggleReaction: (cardId: string, emoji: string, cheer?: boolean) => Promise<void>
  onDocSaved?: (doc: SpaceDocRecord) => void
  initialDoc?: SpaceDocRecord | null
  readOnly?: boolean
}

const LivingDocContext = createContext<LivingDocCardProps | null>(null)

/** Returns true when the current ProseMirror cursor block is a paragraph containing only `/`. */
export function isSlashTriggerAtSelection(
  state: { selection?: { $from?: { parent?: { type?: { name?: string }; textContent?: string } } } } | null | undefined,
): boolean {
  const parent = state?.selection?.$from?.parent
  if (!parent) return false
  if (parent.type?.name && parent.type.name !== "paragraph") return false
  return (parent.textContent ?? "").trim() === "/"
}

/** Detects 409 VERSION_CONFLICT errors returned by saveDoc. */
export function isVersionConflictError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const e = err as {
    status?: unknown
    code?: unknown
    payload?: { code?: unknown; error?: unknown }
    message?: unknown
  }
  if (e.status === 409) return true
  if (e.code === "VERSION_CONFLICT") return true
  if (e.payload?.code === "VERSION_CONFLICT" || e.payload?.error === "VERSION_CONFLICT") return true
  if (typeof e.message === "string" && /VERSION_CONFLICT/i.test(e.message)) return true
  return false
}

/** Prevents background re-renders or hydration from overwriting dirty local edits or an active conflict. */
export function shouldApplyRemoteDocContent(params: {
  hasUnsavedLocalChanges: boolean
  hasConflict: boolean
  forceReload?: boolean
}): boolean {
  if (params.forceReload) return true
  return !params.hasUnsavedLocalChanges && !params.hasConflict
}

function SpaceEmbedNodeView({ node }: { node: { attrs: Record<string, unknown> } }) {
  const ctx = useContext(LivingDocContext)
  if (!ctx) return null

  const attrs = node.attrs || {}
  if (attrs.restricted || attrs.type === "embed_placeholder") {
    return (
      <NodeViewWrapper className="v3-doc-block v3-doc-embed-wrap v3-doc-embed-wrap--locked" contentEditable={false}>
        <div className="v3-embed-header-tag">
          <Lock size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{String(attrs.reason || "This live element is visible only to permitted Space members.")}</span>
        </div>
      </NodeViewWrapper>
    )
  }

  const rawBlock = attrs.block as SpaceBlock | null | undefined
  const resolvedBlock: SpaceBlock =
    rawBlock && typeof rawBlock === "object" && typeof rawBlock.type === "string"
      ? rawBlock
      : resolveLegacySpaceEmbedBlock(attrs, ctx.document)

  return (
    <NodeViewWrapper className="v3-doc-block v3-doc-embed-wrap" contentEditable={false}>
      <div className="v3-embed-header-tag">
        <span className="v3-embed-dot" aria-hidden="true" />
        <span>{getEmbedDisplayLabel(resolvedBlock)}</span>
      </div>
      <BlockNode
        block={resolvedBlock}
        cardId="doc-embed"
        spaceId={ctx.spaceId}
        readOnly={ctx.readOnly}
        document={ctx.document}
        access={ctx.access}
        recordsByEntity={ctx.recordsByEntity}
        queries={ctx.queries}
        reactions={ctx.reactions}
        selectedRecord={ctx.selectedRecord}
        onSelectRecord={ctx.onSelectRecord}
        onCreateRecord={ctx.onCreateRecord}
        onUpdateRecord={ctx.onUpdateRecord}
        onDeleteRecord={ctx.onDeleteRecord}
        onOpenDetailView={ctx.onOpenDetailView}
        onNavigateCard={ctx.onNavigateCard}
        onExportCsv={ctx.onExportCsv}
        onRunAiTask={ctx.onRunAiTask}
        onToggleReaction={ctx.onToggleReaction}
      />
    </NodeViewWrapper>
  )
}

const SpaceEmbedNode = Node.create({
  name: "spaceEmbed",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      block: { default: null },
      embedId: { default: null },
      component: { default: null },
      entityId: { default: null },
      queryIds: { default: null },
      cardId: { default: null },
      props: { default: null },
      restricted: { default: false },
      reason: { default: null },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-type="space-embed"]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ "data-type": "space-embed" }, HTMLAttributes)]
  },

  addNodeView() {
    return ReactNodeViewRenderer(SpaceEmbedNodeView)
  },
})

function parseInlineMarkdownToProseMirror(text: string): Array<Record<string, unknown>> {
  const input = String(text || "")
  if (!input) return []
  const nodes: Array<Record<string, unknown>> = []
  const tokenRe = /(\*\*([^*\n]+)\*\*|__([^_\n]+)__|`([^`\n]+)`|\*([^*\n]+)\*)/g
  let lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = tokenRe.exec(input)) !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: "text", text: input.slice(lastIndex, match.index) })
    }
    if (match[2] || match[3]) {
      nodes.push({ type: "text", text: match[2] || match[3], marks: [{ type: "bold" }] })
    } else if (match[4]) {
      nodes.push({ type: "text", text: match[4], marks: [{ type: "code" }] })
    } else if (match[5]) {
      nodes.push({ type: "text", text: match[5], marks: [{ type: "italic" }] })
    }
    lastIndex = tokenRe.lastIndex
  }
  if (lastIndex < input.length) {
    nodes.push({ type: "text", text: input.slice(lastIndex) })
  }
  return nodes.length > 0 ? nodes : [{ type: "text", text: input }]
}

function markdownToProseMirrorDoc(markdown: string, fallbackTitle: string): Record<string, unknown> {
  const lines = String(markdown || "").split(/\r?\n/)
  const content: Array<Record<string, unknown>> = []
  let taskItems: Array<Record<string, unknown>> = []

  const flushTasks = () => {
    if (taskItems.length > 0) {
      content.push({ type: "taskList", content: taskItems })
      taskItems = []
    }
  }

  for (const rawLine of lines) {
    const line = rawLine.trim()
    if (!line) {
      flushTasks()
      continue
    }
    const hMatch = /^(#{1,3})\s+(.+)$/.exec(line)
    if (hMatch) {
      flushTasks()
      content.push({
        type: "heading",
        attrs: { level: Math.min(3, hMatch[1].length) },
        content: parseInlineMarkdownToProseMirror(hMatch[2].trim()),
      })
      continue
    }
    const tMatch = /^[-*]\s+\[([ xX])\]\s+(.+)$/.exec(line)
    if (tMatch) {
      taskItems.push({
        type: "taskItem",
        attrs: { checked: tMatch[1].toLowerCase() === "x" },
        content: [{ type: "paragraph", content: parseInlineMarkdownToProseMirror(tMatch[2].trim()) }],
      })
      continue
    }
    flushTasks()
    const cleanText = line.replace(/^[-*]\s+/, "")
    content.push({
      type: "paragraph",
      content: parseInlineMarkdownToProseMirror(cleanText),
    })
  }
  flushTasks()

  if (content.length === 0) {
    return {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 1 }, content: [{ type: "text", text: fallbackTitle || "Notes" }] },
        { type: "paragraph", content: [{ type: "text", text: "Write notes or type / to insert a live table, form, chart, or checklist" }] },
      ],
    }
  }
  return { type: "doc", content }
}

function normalizeDocJsonForTiptap(
  docJson: Record<string, unknown> | undefined,
  markdownCache: string | undefined,
  fallbackTitle: string,
): Record<string, unknown> {
  if (docJson && docJson.type === "doc" && Array.isArray(docJson.content)) {
    const rawNodes = docJson.content as Array<Record<string, unknown>>
    const allPlainParagraphs =
      rawNodes.length > 0 && rawNodes.every((n) => n.type === "paragraph")
    if (allPlainParagraphs) {
      const extractedLines = rawNodes.map((n) => {
        if (typeof n.text === "string") return n.text
        if (Array.isArray(n.content)) {
          return (n.content as Array<Record<string, unknown>>)
            .map((c) => (typeof c.text === "string" ? c.text : ""))
            .join("")
        }
        return ""
      })
      if (extractedLines.some((ln) => /^(#{1,3}\s+|[-*]\s+\[[ xX]\]\s+)|\*\*[^*\n]+\*\*/.test(ln.trim()))) {
        return markdownToProseMirrorDoc(
          markdownCache || extractedLines.join("\n"),
          fallbackTitle,
        )
      }
    }
    const mapped = rawNodes.map((node) => {
      if (node.type === "embed_placeholder") {
        return { type: "spaceEmbed", attrs: { restricted: true, reason: node.reason || "Restricted element" } }
      }
      if (typeof node.text === "string" && !node.content && node.type === "paragraph") {
        return { type: "paragraph", content: node.text ? parseInlineMarkdownToProseMirror(node.text) : [] }
      }
      if (
        (node.type === "paragraph" || node.type === "heading") &&
        Array.isArray(node.content) &&
        (node.content as Array<Record<string, unknown>>).every(
          (c) => c.type === "text" && typeof c.text === "string" && !Array.isArray(c.marks),
        )
      ) {
        const joined = (node.content as Array<Record<string, unknown>>).map((c) => String(c.text || "")).join("")
        if (/\*\*[^*\n]+\*\*|`[^`\n]+`/.test(joined)) {
          return { ...node, content: parseInlineMarkdownToProseMirror(joined) }
        }
      }
      return node
    })
    return { type: "doc", content: mapped.length > 0 ? mapped : [{ type: "paragraph", content: [] }] }
  }
  if (docJson && Array.isArray((docJson as { blocks?: unknown[] }).blocks)) {
    const legacy = (docJson as { blocks: Array<Record<string, unknown>> }).blocks
    const out: Array<Record<string, unknown>> = []
    for (const b of legacy) {
      if (b.type === "heading") {
        out.push({ type: "heading", attrs: { level: Number(b.level) || 2 }, content: parseInlineMarkdownToProseMirror(String(b.text || "")) })
      } else if (b.type === "todo") {
        out.push({
          type: "taskList",
          content: [{ type: "taskItem", attrs: { checked: Boolean(b.checked) }, content: [{ type: "paragraph", content: parseInlineMarkdownToProseMirror(String(b.text || "")) }] }],
        })
      } else if (b.type === "embed" && b.embedSpec && typeof b.embedSpec === "object") {
        const spec = b.embedSpec as SpaceEmbedBlockSpec
        out.push({ type: "spaceEmbed", attrs: spec.props })
      } else if (typeof b.text === "string") {
        out.push({ type: "paragraph", content: b.text ? parseInlineMarkdownToProseMirror(b.text) : [] })
      }
    }
    if (out.length > 0) return { type: "doc", content: out }
  }
  return markdownToProseMirrorDoc(markdownCache || "", fallbackTitle)
}

export function LivingDocCard(props: LivingDocCardProps) {
  const {
    spaceId,
    docId,
    initialTitle = "Living Doc",
    initialDoc = null,
    readOnly = false,
    access,
    document,
    onDocSaved,
  } = props
  const isEditable = !readOnly && access === "shape"
  const [title, setTitle] = useState(initialDoc?.title || initialTitle)
  const [docVersion, setDocVersion] = useState(initialDoc?.recordVersion || 1)
  const [saveStatus, setSaveStatus] = useState<"saved" | "saving" | "unsaved">("saved")
  const [conflictState, setConflictState] = useState<{ message: string; copied?: boolean } | null>(null)
  const [slashOpen, setSlashOpen] = useState(false)
  const [insertMenuOpen, setInsertMenuOpen] = useState(false)

  const docVersionRef = useRef(docVersion)
  const titleRef = useRef(title)
  const initialDocRef = useRef(initialDoc)
  const conflictStateRef = useRef(conflictState)
  const hasUnsavedChangesRef = useRef(false)
  const loadedDocKeyRef = useRef<string | null>(null)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hydratingRef = useRef(false)

  useEffect(() => {
    docVersionRef.current = docVersion
    titleRef.current = title
    initialDocRef.current = initialDoc
    conflictStateRef.current = conflictState
  }, [docVersion, title, initialDoc, conflictState])

  const initialContent = useMemo(
    () =>
      initialDoc
        ? normalizeDocJsonForTiptap(
            initialDoc.docJson,
            initialDoc.markdownCache,
            initialDoc.title || initialTitle,
          )
        : markdownToProseMirrorDoc("", initialTitle),
    // Only seed initial Tiptap content cleanly on docId change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [docId],
  )

  const scheduleSave = (json: Record<string, unknown>, markdownText: string) => {
    if (!isEditable || hydratingRef.current) return
    hasUnsavedChangesRef.current = true
    setSaveStatus("unsaved")
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    saveTimerRef.current = setTimeout(async () => {
      setSaveStatus("saving")
      try {
        const res = await saveDoc(spaceId, docId, {
          docJson: json,
          markdownCache: markdownText,
          expectedVersion: docVersionRef.current,
        })
        hasUnsavedChangesRef.current = false
        setConflictState(null)
        setDocVersion(res.doc.recordVersion)
        docVersionRef.current = res.doc.recordVersion
        setSaveStatus("saved")
        track("doc_saved", { spaceId })
        onDocSaved?.(res.doc)
      } catch (err) {
        setSaveStatus("unsaved")
        if (isVersionConflictError(err)) {
          setConflictState({
            message: "A teammate updated these notes — Reload latest or Copy your changes",
          })
        }
      }
    }, 700)
  }

  const editor = useEditor({
    extensions: [
      StarterKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: "Write notes or type / to insert a live table, form, chart, or checklist",
      }),
      SpaceEmbedNode,
    ],
    editable: isEditable,
    content: initialContent,
    onUpdate: ({ editor: ed }) => {
      if (!isEditable || hydratingRef.current) return
      setSlashOpen(isSlashTriggerAtSelection(ed.state))
      scheduleSave(ed.getJSON() as Record<string, unknown>, ed.getText())
    },
    onSelectionUpdate: ({ editor: ed }) => {
      if (!isEditable || hydratingRef.current) return
      setSlashOpen(isSlashTriggerAtSelection(ed.state))
    },
  })

  const isEditorReady = (ed: ReturnType<typeof useEditor>): ed is NonNullable<ReturnType<typeof useEditor>> => {
    if (!ed || ed.isDestroyed) return false
    const internal = ed as unknown as { commandManager?: unknown }
    return Boolean(internal.commandManager)
  }

  useEffect(() => {
    return () => {
      if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (isEditorReady(editor)) {
      editor.setEditable(isEditable)
    }
  }, [editor, isEditable])

  useEffect(() => {
    let active = true
    if (!docId || !isEditorReady(editor)) return
    const docKey = `${spaceId}:${docId}`
    if (loadedDocKeyRef.current !== docKey) {
      loadedDocKeyRef.current = docKey
      hasUnsavedChangesRef.current = false
      setConflictState(null)
    }
    const cached = initialDocRef.current
    if (
      cached &&
      shouldApplyRemoteDocContent({
        hasUnsavedLocalChanges: hasUnsavedChangesRef.current,
        hasConflict: Boolean(conflictStateRef.current),
      })
    ) {
      setTitle(cached.title || initialTitle)
      setDocVersion(cached.recordVersion || 1)
      docVersionRef.current = cached.recordVersion || 1
      hydratingRef.current = true
      try {
        const pmDoc = normalizeDocJsonForTiptap(cached.docJson, cached.markdownCache, cached.title || initialTitle)
        if (isEditorReady(editor)) {
          editor.commands.setContent(pmDoc, { emitUpdate: false })
        }
        setSaveStatus("saved")
      } finally {
        hydratingRef.current = false
      }
    }
    if (readOnly) {
      return
    }
    void getDoc(spaceId, docId)
      .then(({ doc }) => {
        if (!active || !doc || !isEditorReady(editor)) return
        if (
          !shouldApplyRemoteDocContent({
            hasUnsavedLocalChanges: hasUnsavedChangesRef.current,
            hasConflict: Boolean(conflictStateRef.current),
          })
        ) {
          return
        }
        setTitle(doc.title || initialTitle)
        setDocVersion(doc.recordVersion || 1)
        docVersionRef.current = doc.recordVersion || 1
        hydratingRef.current = true
        try {
          const pmDoc = normalizeDocJsonForTiptap(doc.docJson, doc.markdownCache, doc.title || initialTitle)
          if (isEditorReady(editor)) {
            editor.commands.setContent(pmDoc, { emitUpdate: false })
          }
          setSaveStatus("saved")
        } finally {
          hydratingRef.current = false
        }
      })
      .catch(() => {
        hydratingRef.current = false
      })
    return () => {
      active = false
    }
  }, [spaceId, docId, initialTitle, readOnly, editor])

  useEffect(() => {
    if (typeof window === "undefined") return
    const handleInsertDocBlock = (event: Event) => {
      if (!isEditorReady(editor) || !isEditable) return
      const detail = (event as CustomEvent<{ block?: SpaceBlock }>).detail
      const block = detail?.block
      if (!block || typeof block !== "object" || typeof block.type !== "string") return
      editor
        .chain()
        .focus()
        .insertContent([
          { type: "spaceEmbed", attrs: { block } },
          { type: "paragraph" },
        ])
        .run()
    }
    window.addEventListener("spacemango:insert-doc-block", handleInsertDocBlock)
    return () => {
      window.removeEventListener("spacemango:insert-doc-block", handleInsertDocBlock)
    }
  }, [editor, isEditable])

  const handleReloadLatest = async () => {
    if (!docId || !isEditorReady(editor)) return
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current)
    try {
      const { doc } = await getDoc(spaceId, docId)
      if (!doc || !isEditorReady(editor)) return
      setTitle(doc.title || initialTitle)
      setDocVersion(doc.recordVersion || 1)
      docVersionRef.current = doc.recordVersion || 1
      hydratingRef.current = true
      try {
        const pmDoc = normalizeDocJsonForTiptap(doc.docJson, doc.markdownCache, doc.title || initialTitle)
        editor.commands.setContent(pmDoc, { emitUpdate: false })
        hasUnsavedChangesRef.current = false
        setSaveStatus("saved")
        setConflictState(null)
      } finally {
        hydratingRef.current = false
      }
    } catch {
      hydratingRef.current = false
    }
  }

  const handleCopyChanges = async () => {
    if (!isEditorReady(editor)) return
    try {
      await navigator?.clipboard?.writeText?.(editor.getText())
      setConflictState((prev) => (prev ? { ...prev, copied: true } : prev))
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  const insertEmbed = (blockType: BlockType) => {
    if (!isEditorReady(editor) || !isEditable) return

    // Clear "/" paragraph if triggered via slash command
    if (slashOpen) {
      const { $from } = editor.state.selection
      if ($from.parent.textContent.trim() === "/") {
        editor.chain().focus().deleteRange({ from: $from.start(), to: $from.end() }).run()
      }
      setSlashOpen(false)
    }

    const block = buildDefaultEmbedBlock(blockType, document)

    editor
      .chain()
      .focus()
      .insertContent([
        {
          type: "spaceEmbed",
          attrs: { block },
        },
        { type: "paragraph" },
      ])
      .run()
    setInsertMenuOpen(false)
  }

  return (
    <LivingDocContext.Provider value={props}>
      <div className="v3-living-doc" data-card-surface="default">
        <div className="v3-doc-status-bar">
          <div className="v3-doc-status-left">
            <FileText className="v3-doc-icon" size={18} strokeWidth={1.5} aria-hidden="true" />
            <span className="v3-doc-title-text">{title}</span>
          </div>
          <div className="v3-doc-status-right" style={{ position: "relative" }}>
            {!isEditable ? (
              <span className="v3-doc-saved">Read-only</span>
            ) : (
              <>
                {saveStatus === "saving" && (
                  <span className="v3-doc-saving">
                    <LoaderCircle className="v3-spin" size={16} strokeWidth={1.5} aria-hidden="true" /> Saving
                  </span>
                )}
                {saveStatus === "saved" && (
                  <span className="v3-doc-saved">
                    <Check className="v3-check" size={16} strokeWidth={1.5} aria-hidden="true" /> Saved
                  </span>
                )}
                {saveStatus === "unsaved" && (
                  <span className="v3-doc-unsaved">Unsaved changes</span>
                )}
                {editor && (
                  <button
                    type="button"
                    className="v3-btn v3-btn--soft-xs"
                    aria-expanded={insertMenuOpen}
                    aria-haspopup="menu"
                    onClick={() => setInsertMenuOpen((v) => !v)}
                  >
                    <ListPlus size={16} strokeWidth={1.5} aria-hidden="true" />
                    <span>Insert</span>
                  </button>
                )}
              </>
            )}

            {isEditable && editor && insertMenuOpen && (
              <div className="v3-doc-insert-popover" role="menu" aria-label="Insert formatting or live element">
                <button
                  type="button"
                  role="menuitem"
                  className="v3-doc-slash-item"
                  onClick={() => {
                    if (isEditorReady(editor)) {
                      editor.chain().focus().toggleHeading({ level: 2 }).run()
                    }
                    setInsertMenuOpen(false)
                  }}
                >
                  <span><Heading2 size={16} strokeWidth={1.5} aria-hidden="true" style={{ display: "inline", marginRight: 8 }} />Heading</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="v3-doc-slash-item"
                  onClick={() => {
                    if (isEditorReady(editor)) {
                      editor.chain().focus().toggleTaskList().run()
                    }
                    setInsertMenuOpen(false)
                  }}
                >
                  <span><CheckSquare size={16} strokeWidth={1.5} aria-hidden="true" style={{ display: "inline", marginRight: 8 }} />Checklist</span>
                </button>
                <div className="v3-popover-divider" />
                {DOC_EMBED_MENU_ITEMS.slice(0, 8).map((item) => (
                  <button
                    key={item.type}
                    type="button"
                    role="menuitem"
                    className="v3-doc-slash-item"
                    onClick={() => insertEmbed(item.type)}
                  >
                    <span>
                      <Layers size={16} strokeWidth={1.5} aria-hidden="true" style={{ display: "inline", marginRight: 8 }} />
                      {item.label}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {conflictState && (
          <div
            className="v3-doc-conflict-banner"
            role="alert"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "8px",
              flexWrap: "wrap",
              padding: "8px 12px",
              borderRadius: "8px",
              marginBottom: "8px",
              background: "var(--v3-warn-bg, #FEF3C7)",
              color: "var(--v3-warn-ink, #92400E)",
              fontSize: "0.875rem",
            }}
          >
            <span>{conflictState.message}</span>
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <button
                type="button"
                className="v3-btn v3-btn--soft-xs"
                onClick={() => void handleReloadLatest()}
              >
                Reload latest
              </button>
              <button
                type="button"
                className="v3-btn v3-btn--ghost-xs"
                onClick={() => void handleCopyChanges()}
              >
                {conflictState.copied ? "Copied" : "Copy your changes"}
              </button>
            </div>
          </div>
        )}

        <div className="v3-doc-content-flow v3-tiptap-wrap">
          <EditorContent editor={editor} className="v3-tiptap-editor" />

          {slashOpen && isEditable && (
            <div className="v3-slash-menu" role="menu" aria-label="Insert live element">
              <div className="v3-slash-header">Insert live Space element</div>
              {DOC_EMBED_MENU_ITEMS.map((item) => (
                <button
                  key={item.type}
                  type="button"
                  role="menuitem"
                  className="v3-slash-item"
                  onClick={() => insertEmbed(item.type)}
                >
                  <Layers className="v3-slash-icon" size={16} strokeWidth={1.5} aria-hidden="true" />
                  <div>
                    <div className="v3-slash-label">{item.label}</div>
                    <div className="v3-slash-sub">{item.subtitle}</div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </LivingDocContext.Provider>
  )
}
