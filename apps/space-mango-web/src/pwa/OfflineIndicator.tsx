import { WifiOff } from "lucide-react"
import { useOnlineStatus } from "./useOnlineStatus"

export function OfflineIndicator() {
  const isOnline = useOnlineStatus()
  if (isOnline) return null

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-300/60 bg-[#251f18]/95 px-4 py-2 text-xs font-medium text-[#faf7f0] shadow-lg backdrop-blur-md"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
      <span>You’re offline. Cached views stay open until you reconnect.</span>
    </div>
  )
}
