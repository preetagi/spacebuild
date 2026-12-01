import { useEffect, useRef, useState, type ReactNode } from "react"

type LazyMountProps = {
  children: ReactNode
  fallback?: ReactNode
  rootMargin?: string
}

/**
 * Defers mounting heavy or below-fold embeds until they approach the viewport.
 */
export function LazyMount({
  children,
  fallback = <p className="v3-muted-note">Loading element…</p>,
  rootMargin = "240px",
}: LazyMountProps) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === "undefined")

  useEffect(() => {
    if (visible) return
    const el = hostRef.current
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin },
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [visible, rootMargin])

  return <div ref={hostRef}>{visible ? children : fallback}</div>
}
