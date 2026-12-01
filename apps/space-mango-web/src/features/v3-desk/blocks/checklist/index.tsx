import { useMemo, useState } from "react"
import type { SpaceBlockFor } from "@space-mango/spec"
import { canWriteAccess } from "../shared/formatters"
import type { BlockComponentProps } from "../shared/types"

export default function ChecklistBlock({
  block,
  access,
  effectiveReadOnly,
}: BlockComponentProps<SpaceBlockFor<"checklist">>) {
  const itemsSignature = block.props.items
    .map((item) => `${item.id}:${Boolean(item.checked)}`)
    .join("|")
  const [overridesState, setOverridesState] = useState<{
    signature: string
    map: Record<string, boolean>
  }>({ signature: itemsSignature, map: {} })

  const activeOverrides = useMemo(
    () => (overridesState.signature === itemsSignature ? overridesState.map : {}),
    [overridesState, itemsSignature],
  )
  const checkedMap = useMemo(() => {
    const map: Record<string, boolean> = {}
    for (const item of block.props.items) {
      map[item.id] = item.id in activeOverrides ? activeOverrides[item.id] : Boolean(item.checked)
    }
    return map
  }, [block.props.items, activeOverrides])

  const writable = canWriteAccess(access, effectiveReadOnly)
  const doneCount = block.props.items.filter((item) => checkedMap[item.id]).length

  return (
    <div className="v3-checklist-block">
      <div className="v3-block-header">
        {block.props.title && <h3 className="v3-block-title">{block.props.title}</h3>}
        <span className="v3-checklist-progress">
          {doneCount} of {block.props.items.length} done
        </span>
      </div>
      <ul className="v3-checklist-list">
        {block.props.items.map((item) => {
          const checked = Boolean(checkedMap[item.id])
          return (
            <li key={item.id} className="v3-checklist-item">
              <label
                className={checked ? "v3-checklist-label v3-checklist-label--done" : "v3-checklist-label"}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!writable}
                  onChange={() =>
                    setOverridesState({
                      signature: itemsSignature,
                      map: {
                        ...activeOverrides,
                        [item.id]: !checked,
                      },
                    })
                  }
                />
                <span>{item.label}</span>
              </label>
              {item.note && <span className="v3-checklist-note">{item.note}</span>}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
