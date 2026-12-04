import { useState, type FormEvent, type SetStateAction } from "react"
import { X } from "lucide-react"
import type { SpaceCardDefinition as CardSpec, SpaceDocumentV3 } from "@space-mango/spec"
import { compressImageFileToDataUrl } from "../blocks/shared/FieldInputs"
import type { CardTransferModalState } from "./useDeskState"
import type { SpaceDetailResponse, SpaceSummary } from "./ui-types"

export type DeskModalsProps = {
  spaceDetail: SpaceDetailResponse | null
  activeDocument: SpaceDocumentV3 | null
  cardTransferModal: CardTransferModalState
  transferEligibleSpaces: SpaceSummary[]
  transferTargetSpaceId: string
  transferIncludeData: boolean
  transferBusy: boolean
  onCloseTransfer: () => void
  onTransferTargetChange: (spaceId: string) => void
  onTransferIncludeDataChange: (include: boolean) => void
  onConfirmTransfer: (e: FormEvent) => Promise<void>
  directAddCard: CardSpec | null
  directAddValues: Record<string, unknown>
  directAddBusy: boolean
  onCloseDirectAdd: () => void
  onDirectAddValuesChange: (updater: SetStateAction<Record<string, unknown>>) => void
  onConfirmDirectAdd: (e: FormEvent) => Promise<void>
  addCardModalOpen: boolean
  newCardKind: "doc" | "tracker" | "checklist"
  newCardTitle: string
  addCardBusy: boolean
  onCloseAddCard: () => void
  onNewCardKindChange: (kind: "doc" | "tracker" | "checklist") => void
  onNewCardTitleChange: (title: string) => void
  onConfirmAddCard: (e: FormEvent) => Promise<void>
}

export function DeskModals({
  spaceDetail,
  activeDocument,
  cardTransferModal,
  transferEligibleSpaces,
  transferTargetSpaceId,
  transferIncludeData,
  transferBusy,
  onCloseTransfer,
  onTransferTargetChange,
  onTransferIncludeDataChange,
  onConfirmTransfer,
  directAddCard,
  directAddValues,
  directAddBusy,
  onCloseDirectAdd,
  onDirectAddValuesChange,
  onConfirmDirectAdd,
  addCardModalOpen,
  newCardKind,
  newCardTitle,
  addCardBusy,
  onCloseAddCard,
  onNewCardKindChange,
  onNewCardTitleChange,
  onConfirmAddCard,
}: DeskModalsProps) {
  const [imageFieldErrors, setImageFieldErrors] = useState<Record<string, string>>({})
  return (
    <>
      {cardTransferModal && (
        <div
          className="v3-dialog-backdrop v3-dialog-backdrop--high"
          role="dialog"
          aria-modal="true"
          aria-labelledby="v3-card-transfer-title"
        >
          <div className="v3-dialog-window">
            <header className="v3-dialog-header">
              <h2
                id="v3-card-transfer-title"
                style={{ fontSize: "1.1rem", fontWeight: 600, margin: 0, color: "var(--sm-ink)" }}
              >
                {cardTransferModal.mode === "move"
                  ? `Move "${cardTransferModal.card.title}"`
                  : `Copy "${cardTransferModal.card.title}"`}
              </h2>
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Close"
                disabled={transferBusy}
                onClick={onCloseTransfer}
              >
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </header>
            <form
              onSubmit={(e) => void onConfirmTransfer(e)}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                overflow: "hidden",
              }}
            >
              <div className="v3-dialog-scroll-body">
                {transferEligibleSpaces.length === 0 ? (
                  <p className="v3-muted-note">
                    {cardTransferModal.mode === "move"
                      ? "Create another Space first to move this Card into it"
                      : "You don’t have an editable Space to copy this Card into yet"}
                  </p>
                ) : (
                  <>
                    <div style={{ marginBottom: "16px" }}>
                      <label
                        htmlFor="v3-transfer-space-select"
                        style={{
                          display: "block",
                          fontSize: "0.85rem",
                          fontWeight: 500,
                          marginBottom: "8px",
                          color: "var(--sm-ink)",
                        }}
                      >
                        Destination Space
                      </label>
                      <select
                        id="v3-transfer-space-select"
                        className="v3-select"
                        value={transferTargetSpaceId}
                        disabled={transferBusy}
                        onChange={(e) => onTransferTargetChange(e.target.value)}
                      >
                        {transferEligibleSpaces.map((sp) => (
                          <option key={sp.id} value={sp.id}>
                            {sp.name}
                            {sp.id === spaceDetail?.space.id ? " (this Space)" : ""}
                          </option>
                        ))}
                      </select>
                    </div>

                    {cardTransferModal.mode === "copy" && (
                      <label className="v3-checkbox-field" style={{ cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={transferIncludeData}
                          disabled={transferBusy}
                          onChange={(e) => onTransferIncludeDataChange(e.target.checked)}
                        />
                        <span>Include existing entries</span>
                      </label>
                    )}

                    <p className="v3-muted-note" style={{ marginTop: "12px" }}>
                      {cardTransferModal.mode === "move"
                        ? "This Card, its notes, and its entries will move out of this Space into the selected Space."
                        : transferIncludeData
                          ? "A fresh copy of this Card and all of its entries will be added to the selected Space."
                          : "A fresh copy of this Card layout will be added with a clean slate."}
                    </p>
                  </>
                )}
              </div>
              <footer className="v3-dialog-footer">
                <button
                  type="button"
                  className="v3-btn v3-btn--soft"
                  disabled={transferBusy}
                  onClick={onCloseTransfer}
                >
                  Cancel
                </button>
                {transferEligibleSpaces.length > 0 && (
                  <button
                    type="submit"
                    className="v3-btn v3-btn--primary"
                    disabled={transferBusy || !transferTargetSpaceId}
                  >
                    {transferBusy
                      ? cardTransferModal.mode === "move"
                        ? "Moving"
                        : "Copying"
                      : cardTransferModal.mode === "move"
                        ? "Move Card"
                        : "Copy Card"}
                  </button>
                )}
              </footer>
            </form>
          </div>
        </div>
      )}

      {directAddCard && (
        <div
          className="v3-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="v3-direct-add-title"
        >
          <div className="v3-dialog-window">
            <header className="v3-dialog-header">
              <h2
                id="v3-direct-add-title"
                style={{ fontSize: "1.1rem", fontWeight: 600, margin: 0, color: "var(--sm-ink)" }}
              >
                Add entry to {directAddCard.title}
              </h2>
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Close"
                onClick={onCloseDirectAdd}
              >
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </header>
            <form
              onSubmit={(e) => void onConfirmDirectAdd(e)}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                overflow: "hidden",
              }}
            >
              <div className="v3-dialog-scroll-body">
                {(() => {
                  const activeViewId =
                    spaceDetail?.desk.activeViewMap[directAddCard.id] ??
                    directAddCard.defaultViewId
                  const activeView =
                    directAddCard.views.find((v) => v.id === activeViewId) ??
                    directAddCard.views[0]
                  const entityId =
                    activeView?.entityId ||
                    Object.keys(activeDocument?.entities || {})[0] ||
                    "tasks"
                  const entity = activeDocument?.entities[entityId]
                  if (!entity) return <p>No form fields defined</p>

                  return Object.entries(entity.fields).map(([fid, fspec]) => (
                    <div key={fid} style={{ marginBottom: "16px" }}>
                      <label
                        style={{
                          display: "block",
                          fontSize: "0.85rem",
                          fontWeight: 500,
                          marginBottom: "4px",
                          color: "var(--sm-ink)",
                        }}
                      >
                        {fspec.label}
                      </label>
                      {fspec.options && fspec.options.length > 0 && fspec.type !== "tags" ? (
                        <select
                          className="v3-select"
                          required={Boolean(fspec.required)}
                          value={(directAddValues[fid] as string | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                          }
                        >
                          <option value="">Select {fspec.label.toLowerCase()}</option>
                          {fspec.options.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : fspec.type === "textarea" ? (
                        <textarea
                          className="v3-input v3-textarea"
                          rows={3}
                          required={Boolean(fspec.required)}
                          placeholder={fspec.placeholder || `Add ${fspec.label.toLowerCase()}`}
                          value={(directAddValues[fid] as string | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                          }
                        />
                      ) : fspec.type === "number" || fspec.type === "currency" ? (
                        <input
                          type="number"
                          className="v3-input"
                          required={Boolean(fspec.required)}
                          min={fspec.minimum}
                          max={fspec.maximum}
                          step={fspec.step ?? (fspec.type === "currency" ? 0.01 : "any")}
                          placeholder={fspec.placeholder || "0"}
                          value={(directAddValues[fid] as number | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({
                              ...v,
                              [fid]: e.target.value ? Number(e.target.value) : "",
                            }))
                          }
                        />
                      ) : fspec.type === "rating" ? (
                        <input
                          type="number"
                          className="v3-input"
                          min={1}
                          max={fspec.maxRating ?? 5}
                          step={1}
                          required={Boolean(fspec.required)}
                          placeholder={`1 to ${fspec.maxRating ?? 5}`}
                          value={(directAddValues[fid] as number | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({
                              ...v,
                              [fid]: e.target.value ? Number(e.target.value) : "",
                            }))
                          }
                        />
                      ) : fspec.type === "progress" ? (
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={fspec.step ?? 1}
                          value={Number(directAddValues[fid] ?? 0)}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({
                              ...v,
                              [fid]: Number(e.target.value),
                            }))
                          }
                        />
                      ) : fspec.type === "tags" ? (
                        <input
                          type="text"
                          className="v3-input"
                          required={Boolean(fspec.required)}
                          placeholder={fspec.placeholder || "Comma-separated tags"}
                          value={
                            Array.isArray(directAddValues[fid])
                              ? (directAddValues[fid] as string[]).join(", ")
                              : String(directAddValues[fid] ?? "")
                          }
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({
                              ...v,
                              [fid]: e.target.value
                                .split(",")
                                .map((t) => t.trim())
                                .filter(Boolean),
                            }))
                          }
                        />
                      ) : fspec.type === "date" ? (
                        <input
                          type="date"
                          className="v3-input"
                          required={Boolean(fspec.required)}
                          value={(directAddValues[fid] as string | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                          }
                        />
                      ) : fspec.type === "datetime" ? (
                        <input
                          type="datetime-local"
                          className="v3-input"
                          required={Boolean(fspec.required)}
                          value={(directAddValues[fid] as string | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                          }
                        />
                      ) : fspec.type === "boolean" ? (
                        <input
                          type="checkbox"
                          checked={Boolean(directAddValues[fid])}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.checked }))
                          }
                        />
                      ) : fspec.type === "image" ? (
                        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <input
                              type="url"
                              className="v3-input"
                              required={Boolean(fspec.required)}
                              placeholder={fspec.placeholder || "https:// or data:image/"}
                              value={(directAddValues[fid] as string | undefined) ?? ""}
                              onChange={(e) => {
                                setImageFieldErrors((prev) => ({ ...prev, [fid]: "" }))
                                onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                              }}
                            />
                            <label
                              className="v3-btn v3-btn--soft"
                              style={{ cursor: "pointer", whiteSpace: "nowrap" }}
                            >
                              <span>Upload</span>
                              <input
                                type="file"
                                accept="image/*"
                                aria-label={`Upload image for ${fspec.label}`}
                                style={{ display: "none" }}
                                onChange={(e) => {
                                  const file = e.target.files?.[0]
                                  e.currentTarget.value = ""
                                  if (!file) return
                                  setImageFieldErrors((prev) => ({ ...prev, [fid]: "" }))
                                  void compressImageFileToDataUrl(file)
                                    .then((dataUrl) =>
                                      onDirectAddValuesChange((v) => ({ ...v, [fid]: dataUrl })),
                                    )
                                    .catch((err) =>
                                      setImageFieldErrors((prev) => ({
                                        ...prev,
                                        [fid]:
                                          err instanceof Error ? err.message : "Invalid image file",
                                      })),
                                    )
                                }}
                              />
                            </label>
                          </div>
                          {imageFieldErrors[fid] && (
                            <span role="alert" style={{ fontSize: "0.78rem", color: "var(--v3-danger, #B42318)" }}>
                              {imageFieldErrors[fid]}
                            </span>
                          )}
                        </div>
                      ) : (
                        <input
                          type={
                            fspec.type === "email"
                              ? "email"
                              : fspec.type === "url"
                                ? "url"
                                : "text"
                          }
                          className="v3-input"
                          required={Boolean(fspec.required)}
                          placeholder={fspec.placeholder || `Enter ${fspec.label.toLowerCase()}`}
                          value={(directAddValues[fid] as string | undefined) ?? ""}
                          onChange={(e) =>
                            onDirectAddValuesChange((v) => ({ ...v, [fid]: e.target.value }))
                          }
                        />
                      )}
                    </div>
                  ))
                })()}
              </div>
              <footer className="v3-dialog-footer">
                <button
                  type="button"
                  className="v3-btn v3-btn--soft"
                  onClick={onCloseDirectAdd}
                  disabled={directAddBusy}
                >
                  Cancel
                </button>
                <button type="submit" className="v3-btn v3-btn--primary" disabled={directAddBusy}>
                  {directAddBusy ? "Saving" : "Save entry"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}

      {addCardModalOpen && (
        <div
          className="v3-dialog-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="v3-add-card-title"
        >
          <div className="v3-dialog-window">
            <header className="v3-dialog-header">
              <h2
                id="v3-add-card-title"
                style={{ fontSize: "1.1rem", fontWeight: 600, margin: 0, color: "var(--sm-ink)" }}
              >
                Add Card
              </h2>
              <button
                type="button"
                className="v3-icon-btn"
                aria-label="Close"
                onClick={onCloseAddCard}
              >
                <X size={16} strokeWidth={1.5} aria-hidden="true" />
              </button>
            </header>
            <form
              onSubmit={(e) => void onConfirmAddCard(e)}
              style={{
                display: "flex",
                flexDirection: "column",
                flex: "1 1 auto",
                overflow: "hidden",
              }}
            >
              <div className="v3-dialog-scroll-body">
                <div style={{ marginBottom: "16px" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "0.85rem",
                      fontWeight: 500,
                      marginBottom: "8px",
                      color: "var(--sm-ink)",
                    }}
                  >
                    Choose Card type
                  </label>
                  <div style={{ display: "flex", gap: "12px" }}>
                    <button
                      type="button"
                      className={`v3-btn ${
                        newCardKind === "doc" ? "v3-btn--primary" : "v3-btn--soft"
                      }`}
                      onClick={() => onNewCardKindChange("doc")}
                      style={{ flex: 1 }}
                    >
                      Doc Card
                    </button>
                    <button
                      type="button"
                      className={`v3-btn ${
                        newCardKind === "tracker" ? "v3-btn--primary" : "v3-btn--soft"
                      }`}
                      onClick={() => onNewCardKindChange("tracker")}
                      style={{ flex: 1 }}
                    >
                      Tracker Card
                    </button>
                    <button
                      type="button"
                      className={`v3-btn ${
                        newCardKind === "checklist" ? "v3-btn--primary" : "v3-btn--soft"
                      }`}
                      onClick={() => onNewCardKindChange("checklist")}
                      style={{ flex: 1 }}
                    >
                      Checklist Card
                    </button>
                  </div>
                </div>

                <div style={{ marginBottom: "16px" }}>
                  <label
                    style={{
                      display: "block",
                      fontSize: "0.85rem",
                      fontWeight: 500,
                      marginBottom: "4px",
                      color: "var(--sm-ink)",
                    }}
                  >
                    Card title
                  </label>
                  <input
                    type="text"
                    className="v3-input"
                    placeholder="e.g. Weekly Planner, Supply Tracker, Trip Checklist"
                    value={newCardTitle}
                    onChange={(e) => onNewCardTitleChange(e.target.value)}
                    required
                    autoFocus
                  />
                </div>
              </div>
              <footer className="v3-dialog-footer">
                <button
                  type="button"
                  className="v3-btn v3-btn--soft"
                  onClick={onCloseAddCard}
                  disabled={addCardBusy}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="v3-btn v3-btn--primary"
                  disabled={addCardBusy || !newCardTitle.trim()}
                >
                  {addCardBusy ? "Creating" : "Create Card"}
                </button>
              </footer>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
