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
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 p-4"
    >
      <div className="flex w-full max-w-md flex-col gap-4 rounded-2xl border border-stone-200 bg-white p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <QrCode size={18} className="text-amber-600" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-stone-900">Scan Barcode or QR Code</h2>
          </div>
          <button
            type="button"
            aria-label="Close scanner"
            onClick={() => {
              stopCamera()
              onClose()
            }}
            className="rounded-lg p-1 text-stone-500 hover:bg-stone-100"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <p className="text-xs text-stone-500">
          Scanning runs completely on-device. Camera frames are never uploaded.
        </p>

        {cameraActive ? (
          <div className="relative overflow-hidden rounded-xl bg-black">
            <video ref={videoRef} playsInline muted className="h-56 w-full object-cover" />
            <button
              type="button"
              onClick={stopCamera}
              className="absolute bottom-2 right-2 rounded-lg bg-stone-900/80 px-2.5 py-1 text-xs font-medium text-white"
            >
              Stop camera
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleStartCamera()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-stone-300 bg-stone-50 px-4 py-3 text-xs font-semibold text-stone-800 hover:border-amber-500 hover:bg-amber-50"
          >
            <Camera size={16} aria-hidden="true" />
            Start camera scan
          </button>
        )}

        {cameraError && (
          <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {cameraError}
          </div>
        )}

        <form onSubmit={handleManualSubmit} className="flex flex-col gap-2 border-t border-stone-100 pt-3">
          <label htmlFor="manual-barcode-input" className="text-xs font-medium text-stone-700">
            Or enter code manually
          </label>
          <div className="flex gap-2">
            <input
              id="manual-barcode-input"
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="UPC, EAN, ISBN, or QR value…"
              className="flex-1 rounded-lg border border-stone-300 px-3 py-1.5 text-sm text-stone-900"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="rounded-lg bg-stone-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-stone-800 disabled:opacity-50"
            >
              Apply
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
