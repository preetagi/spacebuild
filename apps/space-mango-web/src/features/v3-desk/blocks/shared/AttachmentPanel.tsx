import { useCallback, useEffect, useState, type ChangeEvent } from "react"
import { Download, Paperclip, Trash2, Upload } from "lucide-react"
import {
  deleteRecordAttachmentApi,
  listRecordAttachmentsApi,
  uploadRecordAttachmentApi,
  type AttachmentItem,
} from "../../api-extensions"

export type AttachmentPanelProps = {
  spaceId: string
  recordId: string
  readOnly?: boolean
  actorId?: string
}

const ACCEPTED_TYPES = "image/png,image/jpeg,image/webp,image/gif,application/pdf,text/plain,text/csv"

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const res = typeof reader.result === "string" ? reader.result : ""
      resolve(res.replace(/^data:[^;]+;base64,/, ""))
    }
    reader.onerror = () => reject(new Error("Could not read file."))
    reader.readAsDataURL(file)
  })
}

export function AttachmentPanel({ spaceId, recordId, readOnly = false, actorId }: AttachmentPanelProps) {
  const [items, setItems] = useState<AttachmentItem[]>([])
  const [quotaUsed, setQuotaUsed] = useState(0)
  const [quotaMax, setQuotaMax] = useState(25 * 1024 * 1024)
  const [uploading, setUploading] = useState(false)
  const [errorMsg, setErrorMsg] = useState("")

  const loadAttachments = useCallback(async () => {
    if (!spaceId || !recordId) return
    try {
      const res = await listRecordAttachmentsApi(spaceId, recordId, actorId)
      setItems(res.attachments)
      setQuotaUsed(res.spaceQuotaUsedBytes)
      setQuotaMax(res.spaceQuotaMaxBytes)
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not load attachments.")
    }
  }, [spaceId, recordId, actorId])

  useEffect(() => {
    if (!spaceId || !recordId) return
    let cancelled = false
    listRecordAttachmentsApi(spaceId, recordId, actorId)
      .then((res) => {
        if (cancelled) return
        setItems(res.attachments)
        setQuotaUsed(res.spaceQuotaUsedBytes)
        setQuotaMax(res.spaceQuotaMaxBytes)
      })
      .catch((err) => {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : "Could not load attachments.")
      })
    return () => {
      cancelled = true
    }
  }, [spaceId, recordId, actorId])

  async function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file || readOnly) return
    setUploading(true)
    setErrorMsg("")
    try {
      const contentBase64 = await readFileAsBase64(file)
      await uploadRecordAttachmentApi(
        spaceId,
        recordId,
        {
          filename: file.name,
          mimeType: file.type || "application/octet-stream",
          contentBase64,
        },
        actorId,
      )
      await loadAttachments()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Upload failed. Check file type and 5 MB limit.")
    } finally {
      setUploading(false)
    }
  }

  async function handleDelete(attId: string) {
    if (readOnly) return
    setErrorMsg("")
    try {
      await deleteRecordAttachmentApi(spaceId, attId, actorId)
      setItems((prev) => prev.filter((a) => a.id !== attId))
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not delete attachment.")
    }
  }

  return (
    <section className="flex flex-col gap-2 rounded-xl border border-[var(--sm-border)] bg-[var(--sm-surface-subtle)] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--sm-ink)]">
          <Paperclip size={16} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
          <span>Private attachments ({items.length})</span>
        </div>
        <span className="text-xs tabular-nums text-[var(--sm-ink-muted)]">
          {formatBytes(quotaUsed)} / {formatBytes(quotaMax)}
        </span>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="rounded-md border border-[var(--v3-danger)] bg-[var(--v3-danger-bg)] px-2 py-1 text-xs text-[var(--v3-danger)]"
        >
          {errorMsg}
        </div>
      )}

      {items.length > 0 && (
        <ul className="flex flex-col gap-2">
          {items.map((att) => (
            <li
              key={att.id}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--sm-border)] bg-[var(--sm-surface)] p-2 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2">
                {att.isInlinePreviewable ? (
                  <img
                    src={att.signedUrl}
                    alt={att.filename}
                    className="h-9 w-9 shrink-0 rounded object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded bg-[var(--sm-surface-subtle)] text-xs font-medium text-[var(--sm-ink-muted)]">
                    {att.mimeType.split("/")[1]?.slice(0, 4) || "File"}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="truncate font-medium text-[var(--sm-ink)]">{att.filename}</div>
                  <div className="text-xs tabular-nums text-[var(--sm-ink-muted)]">{formatBytes(att.sizeBytes)}</div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={att.signedUrl}
                  download={att.filename}
                  rel="noopener noreferrer"
                  className="rounded border border-[var(--sm-border)] p-1 text-[var(--sm-ink-muted)] hover:bg-[var(--sm-surface-subtle)]"
                  aria-label={`Download ${att.filename}`}
                >
                  <Download size={16} strokeWidth={1.5} aria-hidden="true" />
                </a>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(att.id)}
                    className="rounded border border-[var(--sm-border)] p-1 text-[var(--sm-ink-muted)] hover:text-[var(--v3-danger)]"
                    aria-label={`Remove ${att.filename}`}
                  >
                    <Trash2 size={16} strokeWidth={1.5} aria-hidden="true" />
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {!readOnly && (
        <label className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-3 py-2 text-xs font-medium text-[var(--sm-ink)] hover:border-[var(--sm-accent)]">
          <Upload size={16} strokeWidth={1.5} aria-hidden="true" />
          <span>{uploading ? "Uploading" : "Upload private image or PDF (max 5 MB)"}</span>
          <input
            type="file"
            accept={ACCEPTED_TYPES}
            disabled={uploading}
            onChange={(e) => void handleFileSelect(e)}
            className="sr-only"
          />
        </label>
      )}
    </section>
  )
}
