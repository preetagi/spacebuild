import { useEffect, useRef, useState, type FormEvent } from "react"
import { Camera, QrCode, X } from "lucide-react"

export type BarcodeScannerModalProps = {
  open: boolean
  onClose: () => void
  onCodeDetected: (code: string) => void
}

type BrowserBarcodeDetector = {
  detect: (source: HTMLVideoElement) => Promise<Array<{ rawValue?: string }>>
}

const DUPLICATE_DEBOUNCE_MS = 1800

/**
 * Local-only Barcode / QR Scanner modal (#14).
 * - Requires explicit user tap to start the camera (never auto-starts on mount).
 * - Decodes strictly on-device via browser BarcodeDetector (ZERO camera frame uploads).
 * - Always provides a keyboard-accessible manual code fallback when camera or BarcodeDetector is unavailable.
 */
export function BarcodeScannerModal({ open, onClose, onCodeDetected }: BarcodeScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const lastScanRef = useRef<{ code: string; at: number }>({ code: "", at: 0 })

  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState("")
  const [manualCode, setManualCode] = useState("")

  const supportsBarcodeDetector =
    typeof window !== "undefined" && "BarcodeDetector" in window

  function stopTracksOnly() {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) track.stop()
      streamRef.current = null
    }
  }

  function stopCamera() {
    stopTracksOnly()
    setCameraActive(false)
  }

  useEffect(() => {
    if (!open) stopTracksOnly()
    return () => stopTracksOnly()
  }, [open])

  function emitCode(raw: string) {
    const clean = raw.trim()
    if (!clean) return
    const now = Date.now()
    if (lastScanRef.current.code === clean && now - lastScanRef.current.at < DUPLICATE_DEBOUNCE_MS) {
      return
    }
    lastScanRef.current = { code: clean, at: now }
    stopCamera()
    onCodeDetected(clean)
    onClose()
  }

  async function handleStartCamera() {
    setCameraError("")
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("Camera access is not available on this device. Use manual entry below.")
      return
    }
    if (!supportsBarcodeDetector) {
      setCameraError("Live barcode scanning is not supported in this browser. Enter the code manually below.")
      return
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },
        audio: false,
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setCameraActive(true)

      const Ctor = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => BrowserBarcodeDetector }).BarcodeDetector
      const detector = new Ctor({ formats: ["qr_code", "ean_13", "ean_8", "code_128", "upc_a", "upc_e"] })

      const poll = async () => {
        if (!streamRef.current || !videoRef.current) return
        try {
          const results = await detector.detect(videoRef.current)
          const first = results.find((r) => r.rawValue && r.rawValue.trim())
          if (first?.rawValue) {
            emitCode(first.rawValue)
            return
          }
        } catch {
          // Continue scanning on transient frame decode error
        }
        if (streamRef.current) {
          window.requestAnimationFrame(() => void poll())
        }
      }
      window.requestAnimationFrame(() => void poll())
    } catch {
      setCameraError("Camera permission was denied or unavailable. Enter the barcode/QR value manually below.")
      stopCamera()
    }
  }

  function handleManualSubmit(e: FormEvent) {
    e.preventDefault()
    if (!manualCode.trim()) return
    emitCode(manualCode)
    setManualCode("")
  }

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Scan barcode or QR code"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
    >
      <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-[var(--sm-border)] bg-[var(--sm-surface)] p-5 shadow-md">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode size={18} strokeWidth={1.5} className="text-[var(--sm-ink-muted)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--sm-ink)]">Scan Barcode or QR Code</h2>
          </div>
          <button
            type="button"
            aria-label="Close scanner"
            onClick={() => {
              stopCamera()
              onClose()
            }}
            className="rounded-lg p-1 text-[var(--sm-ink-muted)] hover:bg-[var(--sm-surface-subtle)]"
          >
            <X size={16} strokeWidth={1.5} aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs text-[var(--sm-ink-muted)]">
          Scanning runs completely on-device. Camera frames are never uploaded
        </p>

        {cameraActive ? (
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
            <button
              type="button"
              onClick={stopCamera}
              className="absolute bottom-2 right-2 rounded-lg bg-[var(--sm-ink)] px-3 py-1 text-xs font-medium text-[var(--sm-bg)]"
            >
              Stop camera
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleStartCamera()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-[var(--sm-border-strong)] bg-[var(--sm-surface-subtle)] px-4 py-3 text-xs font-semibold text-[var(--sm-ink)] hover:border-[var(--sm-accent)] hover:bg-[var(--sm-surface-tinted)]"
          >
            <Camera size={16} strokeWidth={1.5} aria-hidden="true" />
            Start camera scan
          </button>
        )}

        {cameraError && (
          <div
            role="alert"
            className="rounded-lg border border-[var(--sm-border-strong)] bg-[var(--v3-warning-bg)] px-3 py-2 text-xs text-[var(--sm-ink)]"
          >
            {cameraError}
          </div>
        )}

        <form onSubmit={handleManualSubmit} className="flex flex-col gap-2 border-t border-[var(--sm-border)] pt-3">
          <label htmlFor="manual-barcode-input" className="text-xs font-medium text-[var(--sm-ink)]">
            Or enter code manually
          </label>
          <div className="flex gap-2">
            <input
              id="manual-barcode-input"
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="UPC, EAN, ISBN, or QR value"
              className="flex-1 rounded-lg border border-[var(--sm-border-strong)] bg-[var(--sm-surface)] px-3 py-2 text-sm text-[var(--sm-ink)] placeholder:text-[var(--sm-ink-muted)]"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="rounded-lg bg-[var(--sm-ink)] px-3 py-2 text-xs font-semibold text-[var(--sm-bg)] hover:opacity-90 disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
