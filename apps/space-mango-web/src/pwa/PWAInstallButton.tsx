import { useState } from "react"
import { Check, Copy, Download, Laptop, Share, Smartphone, X } from "lucide-react"
import { usePWAInstall } from "./usePWAInstall"

const MAC_INSTALL_CMD = "./installers/macos/install-space-mango.command"
const WIN_INSTALL_CMD = "powershell -ExecutionPolicy Bypass -File .\\installers\\windows\\install-space-mango.ps1"

export function PWAInstallButton() {
  const {
    canPromptInstall,
    isInstalled,
    installing,
    platform,
    isIOS,
    isMac,
    isWindows,
    install,
  } = usePWAInstall()
  const [modalOpen, setModalOpen] = useState(false)
  const [copiedKey, setCopiedKey] = useState<string>("")
  const [tab, setTab] = useState<"mobile" | "macos" | "windows">(() =>
    isMac ? "macos" : isWindows ? "windows" : "mobile",
  )

  if (isInstalled) return null

  async function handlePrimaryClick() {
    if (canPromptInstall) {
      const outcome = await install()
      if (outcome === "accepted") return
    }
    setModalOpen(true)
  }

  async function copyCommand(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => setCopiedKey(""), 2000)
    } catch {
      // Clipboard blocked in restricted iframe; text remains selectable
    }
  }

  return (
    <>
      <button
        type="button"
        className="v3-shortcut-pill-btn inline-flex items-center gap-1.5 px-2.5 text-xs font-medium"
        style={{ width: "auto" }}
        aria-label="Install Space Mango App"
        title="Install Space Mango on Mac, Windows, or Mobile"
        disabled={installing}
        onClick={() => void handlePrimaryClick()}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span className="hidden sm:inline">{installing ? "Installing…" : "Install App"}</span>
      </button>

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-app-modal-title"
          onClick={() => setModalOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-[#2a231b]/15 bg-[#faf7f0] p-6 text-[#1f1a14] shadow-2xl"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt=""
                  className="h-11 w-11 rounded-xl border border-black/10"
                />
                <div>
                  <h2 id="install-app-modal-title" className="text-base font-semibold">
                    Install Space Mango App
                  </h2>
                  <p className="text-xs text-[#5f5548]">
                    Launches straight into your Spaces — separate from the public website.
                  </p>
                </div>
              </div>
              <button
                type="button"
                aria-label="Close install dialog"
                className="rounded-lg p-1.5 text-[#5f5548] hover:bg-black/5"
                onClick={() => setModalOpen(false)}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            {canPromptInstall && (
              <div className="mt-4 rounded-xl border border-[#d97706]/30 bg-[#fef3c7]/60 p-3.5">
                <div className="flex items-center justify-between gap-3">
                  <p className="text-xs font-medium text-[#78350f]">
                    Your browser supports one-click standalone installation.
                  </p>
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1f1a14] px-3 py-1.5 text-xs font-medium text-[#faf7f0] hover:bg-[#332b22]"
                    onClick={() => void install().then((o) => { if (o === "accepted") setModalOpen(false) })}
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    Install now
                  </button>
                </div>
              </div>
            )}

            <div className="mt-4 flex gap-1.5 rounded-xl bg-black/5 p-1" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "mobile"}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === "mobile" ? "bg-white text-[#1f1a14] shadow-xs" : "text-[#5f5548] hover:text-[#1f1a14]"
                }`}
                onClick={() => setTab("mobile")}
              >
                <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                iOS &amp; Android
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "macos"}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === "macos" ? "bg-white text-[#1f1a14] shadow-xs" : "text-[#5f5548] hover:text-[#1f1a14]"
                }`}
                onClick={() => setTab("macos")}
              >
                <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                macOS
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "windows"}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === "windows" ? "bg-white text-[#1f1a14] shadow-xs" : "text-[#5f5548] hover:text-[#1f1a14]"
                }`}
                onClick={() => setTab("windows")}
              >
                <Laptop className="h-3.5 w-3.5" aria-hidden="true" />
                Windows
              </button>
            </div>

            {tab === "mobile" && (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#3d352c]">
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">
                    iPhone &amp; iPad (Safari){isIOS ? " — Detected" : ""}
                  </p>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                    <li className="flex items-center gap-1">
                      Tap the Share icon <Share className="inline h-3.5 w-3.5" aria-hidden="true" /> in Safari.
                    </li>
                    <li>Scroll down and tap <strong>Add to Home Screen</strong>.</li>
                    <li>Open Space Mango from your Home Screen — it launches straight into your Spaces.</li>
                  </ol>
                </div>
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">
                    Android (Chrome / Edge){platform === "android" ? " — Detected" : ""}
                  </p>
                  <ol className="mt-1.5 list-decimal space-y-1 pl-4">
                    <li>Tap the browser menu (<strong>⋮</strong>) and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
                    <li>Launch Space Mango as a full-screen standalone app.</li>
                  </ol>
                </div>
              </div>
            )}

            {tab === "macos" && (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#3d352c]">
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">Option 1 — Instant Desktop App (Chrome / Edge / Safari)</p>
                  <p className="mt-1">
                    In Chrome or Edge click the install icon in the address bar; in Safari choose{" "}
                    <strong>File → Add to Dock</strong>. It opens directly at <code>/?view=apps</code>.
                  </p>
                </div>
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">Option 2 — Standalone Local macOS App Bundle</p>
                  <p className="mt-1">
                    Installs <code>~/Applications/Space Mango.app</code> with a local app-only server (skips the marketing website):
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#1f1a14] px-3 py-2 font-mono text-[11px] text-[#faf7f0]">
                    <span className="truncate">{MAC_INSTALL_CMD}</span>
                    <button
                      type="button"
                      className="shrink-0 rounded p-1 hover:bg-white/10"
                      aria-label="Copy macOS install command"
                      onClick={() => void copyCommand("mac", MAC_INSTALL_CMD)}
                    >
                      {copiedKey === "mac" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {tab === "windows" && (
              <div className="mt-4 space-y-3 text-xs leading-relaxed text-[#3d352c]">
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">Option 1 — Instant Desktop App (Edge / Chrome)</p>
                  <p className="mt-1">
                    Click the install icon in the address bar or open <strong>Apps → Install Space Mango</strong> to pin it to your taskbar.
                  </p>
                </div>
                <div className="rounded-xl border border-black/10 bg-white p-3.5">
                  <p className="font-semibold text-[#1f1a14]">Option 2 — Standalone Local Windows Installer</p>
                  <p className="mt-1">
                    Creates Desktop &amp; Start Menu shortcuts launching Space Mango in local app-only window mode (no marketing website):
                  </p>
                  <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-[#1f1a14] px-3 py-2 font-mono text-[11px] text-[#faf7f0]">
                    <span className="truncate">{WIN_INSTALL_CMD}</span>
                    <button
                      type="button"
                      className="shrink-0 rounded p-1 hover:bg-white/10"
                      aria-label="Copy Windows install command"
                      onClick={() => void copyCommand("win", WIN_INSTALL_CMD)}
                    >
                      {copiedKey === "win" ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  )
}
