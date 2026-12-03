import {
  Component,
  lazy,
  Suspense,
  useEffect,
  useState,
  type FormEvent,
  type ReactNode,
} from "react"
import type { User } from "firebase/auth"
import { changeAccountScope, setAuthClient } from "./client"
import { Button } from "@/components/ui/button"
import App from "@/App"
import { MarketingHome } from "@/MarketingHome"
import { MarketingManifesto } from "@/MarketingManifesto"

const PublicSpaceDesk = lazy(() =>
  import("@/features/v3-desk/SpaceDesk").then((m) => ({ default: m.SpaceDesk })),
)

type Config = {
  provider: "local" | "oidc" | "firebase"
  projectId?: string
}

type Mode = "signin" | "signup" | "forgot" | "reset"

type FirebaseAuthRuntime = {
  authModule: typeof import("firebase/auth")
  firebaseModule: typeof import("@/lib/firebase")
}

let firebaseAuthRuntimePromise: Promise<FirebaseAuthRuntime> | null = null

/** Lazily loads Firebase Auth and client singletons only when provider === "firebase". */
function loadFirebaseAuthRuntime(): Promise<FirebaseAuthRuntime> {
  if (!firebaseAuthRuntimePromise) {
    firebaseAuthRuntimePromise = Promise.all([
      import("firebase/auth"),
      import("@/lib/firebase"),
    ])
      .then(([authModule, firebaseModule]) => ({ authModule, firebaseModule }))
      .catch((err) => {
        firebaseAuthRuntimePromise = null
        throw err
      })
  }
  return firebaseAuthRuntimePromise
}

class WorkspaceErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props)
    this.state = { hasError: false, message: "" }
  }

  static getDerivedStateFromError(error: Error) {
    return {
      hasError: true,
      message: error?.message || "Something went wrong while opening your workspace.",
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <main className="auth-screen">
          <div className="auth-card">
            <img className="origin-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
            <h1>Something interrupted your Space.</h1>
            <p>{this.state.message}</p>
            <Button type="button" onClick={() => window.location.reload()}>
              Reload Space Mango
            </Button>
          </div>
        </main>
      )
    }
    return this.props.children
  }
}

const publicShareMatch = () => {
  const path = window.location.pathname.replace(/\/+$/, "") || "/"
  const m = /^\/s\/([a-zA-Z0-9_-]+)$/.exec(path)
  if (m) return m[1]
  return new URLSearchParams(window.location.search).get("share") || ""
}

const isRecovery = () => {
  const params = new URL(window.location.href).searchParams
  return (
    params.get("auth") === "recovery" ||
    (params.get("mode") === "resetPassword" && Boolean(params.get("oobCode")))
  )
}

const isStandaloneApp = () =>
  typeof window !== "undefined" &&
  (window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: minimal-ui)").matches ||
    (window.navigator as Navigator & { standalone?: boolean }).standalone === true)

const isMarketingHome = () => {
  if (isStandaloneApp()) return false
  const params = new URLSearchParams(window.location.search)
  const path = window.location.pathname.replace(/\/+$/, "") || "/"
  if (path === "/app") return false
  return (
    (path === "/" || path === "/manifesto") &&
    !params.has("app") &&
    !params.has("draft") &&
    params.get("view") !== "apps" &&
    params.get("settings") !== "1" &&
    params.get("auth") !== "recovery" &&
    !(params.get("mode") === "resetPassword" && Boolean(params.get("oobCode"))) &&
    params.get("create") !== "1" &&
    params.get("login") !== "1"
  )
}

function recoveryMarker(enabled: boolean) {
  const url = new URL(window.location.href)
  if (enabled) url.searchParams.set("auth", "recovery")
  else url.searchParams.delete("auth")
  window.history.replaceState(null, "", url.pathname + url.search + url.hash)
}

function scopeRecovery(identity: string) {
  const previous = localStorage.getItem("space-mango:workspace-owner")
  if (previous !== identity) {
    if (previous === null && identity === "local") {
      localStorage.setItem("space-mango:workspace-owner", identity)
      return
    }
    localStorage.removeItem("space-mango:pending-app-build")
    localStorage.removeItem("space-mango:active-app")
    if (previous) clearAppLink()
    localStorage.setItem("space-mango:workspace-owner", identity)
  }
}

function clearAppLink() {
  localStorage.removeItem("space-mango:pending-app-build")
  localStorage.removeItem("space-mango:active-app")
  const url = new URL(window.location.href)
  url.searchParams.delete("app")
  url.searchParams.delete("draft")
  window.history.replaceState(null, "", url.pathname + url.search + url.hash)
}

function clearSpaceMangoStorage() {
  for (const storage of [window.localStorage, window.sessionStorage]) {
    try {
      const keysToRemove: string[] = []
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i)
        if (key && key.startsWith("spacemango:")) {
          keysToRemove.push(key)
        }
      }
      for (const key of keysToRemove) {
        storage.removeItem(key)
      }
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }
}

function formatFirebaseAuthError(failure: unknown): string {
  const code =
    typeof failure === "object" && failure !== null && "code" in failure
      ? String((failure as { code?: string }).code || "")
      : ""

  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return "Sign-in window was closed before finishing. Try again when ready."
    case "auth/popup-blocked":
      return "Your browser blocked the Google sign-in window. Allow popups for this site and try again."
    case "auth/operation-not-allowed":
      return "Email and password sign-in is not enabled yet. Continue with Google, or enable Email/Password in Firebase Authentication."
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
      return "Check your email and password and try again."
    case "auth/email-already-in-use":
      return "An account with this email already exists. Try signing in instead."
    case "auth/weak-password":
      return "Choose a password with at least 8 characters."
    case "auth/invalid-email":
      return "Enter a valid email address."
    case "auth/too-many-requests":
      return "Too many attempts right now. Wait a moment and try again."
    case "auth/expired-action-code":
    case "auth/invalid-action-code":
      return "This reset link has expired or already been used. Request a new one."
    default:
      return failure instanceof Error ? failure.message : "Couldn’t sign in. Try again."
  }
}

export function AuthGate() {
  const [config, setConfig] = useState<Config | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(() => !isMarketingHome())
  const [error, setError] = useState("")
  const [notice, setNotice] = useState("")
  const [mode, setMode] = useState<Mode>(() =>
    isRecovery()
      ? "reset"
      : new URLSearchParams(window.location.search).get("create") === "1"
        ? "signup"
        : "signin",
  )
  const creating = mode === "signup"
  const [busy, setBusy] = useState(false)
  const [resendBusy, setResendBusy] = useState(false)
  const [resendSent, setResendSent] = useState(false)

  useEffect(() => {
    if (isMarketingHome()) return
    let disposed = false
    let unsubscribe: (() => void) | undefined
    let currentIdentity = ""

    void fetch("/api/auth/config", { credentials: "same-origin" })
      .then(async (response) => {
        if (!response.ok) throw new Error("Couldn’t connect to Space Mango. Reload to try again.")
        const value = (await response.json()) as Config
        if (disposed) return
        if (!["local", "firebase", "oidc"].includes(value.provider)) {
          throw new Error("Sign-in is unavailable. Try again later.")
        }
        setConfig(value)
        if (value.provider === "local") {
          scopeRecovery("local")
          setLoading(false)
          return
        }
        if (value.provider === "oidc") {
          const status = (await fetch("/api/auth/status", { credentials: "same-origin" }).then((r) =>
            r.json(),
          )) as { authenticated?: boolean }
          if (disposed) return
          if (!status.authenticated) {
            if (!isMarketingHome()) window.location.assign("/auth/login")
            setLoading(false)
          } else {
            scopeRecovery("oidc")
            setLoading(false)
          }
          return
        }

        const {
          authModule: { onAuthStateChanged },
          firebaseModule: { firebaseAuth, testFirestoreConnection },
        } = await loadFirebaseAuthRuntime()
        if (disposed) return

        setAuthClient(firebaseAuth)
        void testFirestoreConnection()

        unsubscribe = onAuthStateChanged(firebaseAuth, (nextUser) => {
          if (disposed) return
          const identity = nextUser ? `firebase:${value.projectId || "default"}:${nextUser.uid}` : ""
          if (currentIdentity !== identity) {
            changeAccountScope()
            if (identity) scopeRecovery(identity)
            else if (currentIdentity) clearAppLink()
            currentIdentity = identity
          }
          setUser(nextUser)
          setLoading(false)
        })
      })
      .catch((failure: unknown) => {
        if (!disposed) {
          setError(failure instanceof Error ? failure.message : "Sign-in is unavailable.")
          setLoading(false)
        }
      })

    const expired = () => {
      setError("Your sign-in expired. Please sign in again.")
      void loadFirebaseAuthRuntime().then(
        ({ authModule: { signOut: firebaseSignOut }, firebaseModule: { firebaseAuth } }) =>
          firebaseSignOut(firebaseAuth),
      )
    }
    window.addEventListener("workspace-auth-expired", expired)

    return () => {
      disposed = true
      unsubscribe?.()
      setAuthClient(null)
      changeAccountScope()
      window.removeEventListener("workspace-auth-expired", expired)
    }
  }, [])

  async function signOut() {
    try {
      const {
        authModule: { signOut: firebaseSignOut },
        firebaseModule: { firebaseAuth },
      } = await loadFirebaseAuthRuntime()
      await firebaseSignOut(firebaseAuth)
      clearSpaceMangoStorage()
      clearAppLink()
      changeAccountScope()
      setUser(null)
    } catch {
      setError("Couldn’t sign out. Try again.")
    }
  }

  async function resendVerificationEmail() {
    if (resendBusy) return
    setResendBusy(true)
    try {
      const {
        authModule: { sendEmailVerification },
        firebaseModule: { firebaseAuth },
      } = await loadFirebaseAuthRuntime()
      if (firebaseAuth.currentUser) {
        await sendEmailVerification(firebaseAuth.currentUser)
        setResendSent(true)
      }
    } catch {
      // Non-blocking; user can retry
    } finally {
      setResendBusy(false)
    }
  }

  function switchMode(next: Mode) {
    recoveryMarker(next === "reset")
    setMode(next)
    setError("")
    setNotice("")
  }

  async function googleSignIn() {
    if (busy) return
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const {
        authModule: { signInWithPopup },
        firebaseModule: { firebaseAuth, googleAuthProvider },
      } = await loadFirebaseAuthRuntime()
      await signInWithPopup(firebaseAuth, googleAuthProvider)
    } catch (failure) {
      setError(formatFirebaseAuthError(failure))
    } finally {
      setBusy(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    const data = new FormData(event.currentTarget)
    const email = String(data.get("email") || "").trim()
    const password = String(data.get("password") || "")
    setBusy(true)
    setError("")
    setNotice("")
    try {
      const {
        authModule: {
          confirmPasswordReset,
          createUserWithEmailAndPassword,
          sendEmailVerification,
          sendPasswordResetEmail,
          signInWithEmailAndPassword,
          updatePassword,
        },
        firebaseModule: { firebaseAuth },
      } = await loadFirebaseAuthRuntime()
      if (mode === "forgot") {
        await sendPasswordResetEmail(firebaseAuth, email)
        setNotice(
          "If an account uses this email, you’ll receive a password reset link shortly.",
        )
        return
      }
      if (mode === "reset") {
        if (password !== String(data.get("confirmPassword") || "")) {
          throw new Error("Your passwords don’t match. Enter them again.")
        }
        const oobCode = new URLSearchParams(window.location.search).get("oobCode")?.trim() || ""
        if (oobCode) {
          await confirmPasswordReset(firebaseAuth, oobCode, password)
          const url = new URL(window.location.href)
          url.searchParams.delete("oobCode")
          url.searchParams.delete("mode")
          window.history.replaceState(null, "", url.pathname + url.search + url.hash)
          switchMode("signin")
          setNotice("Your password has been updated. Sign in with your new password.")
          return
        }
        if (!firebaseAuth.currentUser) {
          throw new Error("Sign in first or request a password reset email.")
        }
        await updatePassword(firebaseAuth.currentUser, password)
        switchMode("signin")
        setNotice("Your password has been updated.")
        return
      }
      if (creating) {
        const cred = await createUserWithEmailAndPassword(firebaseAuth, email, password)
        void sendEmailVerification(cred.user).catch(() => {
          // Non-fatal; user can still access Cloud SQL APIs immediately
        })
      } else {
        await signInWithEmailAndPassword(firebaseAuth, email, password)
      }
    } catch (failure) {
      setError(formatFirebaseAuthError(failure))
    } finally {
      setBusy(false)
    }
  }

  if (loading) {
    return (
      <main className="workspace-loading" role="status">
        Opening Space Mango…
      </main>
    )
  }
  if (isMarketingHome()) {
    return window.location.pathname.replace(/\/+$/, "") === "/manifesto" ? (
      <MarketingManifesto />
    ) : (
      <MarketingHome />
    )
  }
  if (config?.provider === "local" || config?.provider === "oidc") {
    return (
      <WorkspaceErrorBoundary>
        <App key={config.provider} />
      </WorkspaceErrorBoundary>
    )
  }
  if (user && config && mode !== "reset") {
    return (
      <WorkspaceErrorBoundary>
        {!user.emailVerified && (
          <div
            role="status"
            style={{
              position: "fixed",
              bottom: "14px",
              left: "50%",
              transform: "translateX(-50%)",
              zIndex: 45,
              display: "inline-flex",
              alignItems: "center",
              gap: "8px",
              padding: "6px 12px",
              borderRadius: "999px",
              background: "rgba(255, 251, 235, 0.96)",
              border: "1px solid rgba(217, 119, 6, 0.35)",
              color: "#92400e",
              fontSize: "0.78rem",
              boxShadow: "0 4px 14px rgba(0, 0, 0, 0.08)",
            }}
          >
            <button
              type="button"
              disabled={resendBusy}
              onClick={() => void resendVerificationEmail()}
              style={{
                background: "transparent",
                border: "none",
                padding: 0,
                color: "inherit",
                fontWeight: 600,
                cursor: resendBusy ? "default" : "pointer",
              }}
            >
              {resendSent
                ? "Verification email sent"
                : resendBusy
                  ? "Sending…"
                  : "Verify your email (Resend)"}
            </button>
          </div>
        )}
        <App key={`firebase:${config.projectId || "default"}:${user.uid}`} onSignOut={signOut} />
      </WorkspaceErrorBoundary>
    )
  }
  const oobCode = new URLSearchParams(window.location.search).get("oobCode")?.trim() || ""
  const canResetPassword = Boolean(user || oobCode)
  const shareToken = publicShareMatch()
  if (
    shareToken &&
    config?.provider === "firebase" &&
    !user &&
    new URLSearchParams(window.location.search).get("login") !== "1"
  ) {
    return (
      <WorkspaceErrorBoundary>
        <Suspense
          fallback={
            <main className="workspace-loading" role="status">
              Opening shared Space…
            </main>
          }
        >
          <PublicSpaceDesk initialShareToken={shareToken} />
        </Suspense>
      </WorkspaceErrorBoundary>
    )
  }

  return (
    <main className="auth-screen">
      <form className="auth-card" onSubmit={(event) => void submit(event)}>
        <img className="origin-mark" src="/brand/space-mango-orbit.png" alt="" aria-hidden="true" />
        <h1>
          {mode === "forgot"
            ? "Forgot your password?"
            : mode === "reset"
              ? "Choose a new password."
              : creating
                ? "Your space starts here."
                : "Welcome to Space Mango."}
        </h1>
        <p>
          {mode === "forgot"
            ? "We’ll email you a link to reset it."
            : mode === "reset"
              ? "Use at least 8 characters for your new password."
              : "Your apps, ready when you are."}
        </p>
        {config?.provider === "firebase" && (
          <>
            {(mode === "signin" || mode === "signup") && (
              <>
                <div className="auth-social" aria-label="Social sign-in">
                  <button type="button" disabled={busy} onClick={() => void googleSignIn()}>
                    Continue with Google
                  </button>
                </div>
                <div className="auth-divider">or use email</div>
              </>
            )}
            {mode !== "reset" && (
              <>
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  name="email"
                  type="email"
                  autoComplete="email"
                  required
                  maxLength={320}
                  disabled={busy}
                />
              </>
            )}
            {mode !== "forgot" && (mode !== "reset" || canResetPassword) && (
              <>
                <label htmlFor="auth-password">
                  {mode === "reset" ? "New password" : "Password"}
                </label>
                <input
                  id="auth-password"
                  name="password"
                  type="password"
                  autoComplete={
                    creating || mode === "reset" ? "new-password" : "current-password"
                  }
                  required
                  minLength={creating || mode === "reset" ? 8 : 1}
                  disabled={busy}
                />
                {mode === "reset" && (
                  <>
                    <label htmlFor="auth-confirm">Confirm new password</label>
                    <input
                      id="auth-confirm"
                      name="confirmPassword"
                      type="password"
                      autoComplete="new-password"
                      required
                      minLength={8}
                      disabled={busy}
                    />
                  </>
                )}
              </>
            )}
            {mode === "reset" && !canResetPassword ? (
              <>
                <p role="status">
                  This reset link is unavailable. Request a new link and open it in this browser.
                </p>
                <Button type="button" onClick={() => switchMode("forgot")}>
                  Request a new reset link
                </Button>
              </>
            ) : (
              <Button type="submit" disabled={busy}>
                {busy
                  ? "One moment…"
                  : mode === "forgot"
                    ? "Send reset link"
                    : mode === "reset"
                      ? "Save new password"
                      : creating
                        ? "Create account"
                        : "Sign in"}
              </Button>
            )}
            {mode === "signin" && (
              <button
                className="auth-switch"
                type="button"
                disabled={busy}
                onClick={() => switchMode("forgot")}
              >
                Forgot password?
              </button>
            )}
            <button
              className="auth-switch"
              type="button"
              disabled={busy}
              onClick={() => switchMode(mode === "signin" ? "signup" : "signin")}
            >
              {mode === "signin" ? "New here? Create an account" : "Back to sign in"}
            </button>
            <a className="auth-switch" href="/">
              Back to Space Mango
            </a>
          </>
        )}
        <p className={error ? "auth-error" : "auth-notice"} role={error ? "alert" : "status"}>
          {error || notice}
        </p>
      </form>
    </main>
  )
}
