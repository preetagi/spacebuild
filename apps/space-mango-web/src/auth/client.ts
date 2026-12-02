import type { Auth } from "firebase/auth"

let client: Auth | null = null
let accountRequests = new AbortController()

export function setAuthClient(value: Auth | null) {
  client = value
}

export function changeAccountScope() {
  accountRequests.abort()
  accountRequests = new AbortController()
}

export async function getAccessToken(): Promise<string | null> {
  if (!client?.currentUser) return null
  try {
    return await client.currentUser.getIdToken()
  } catch {
    return null
  }
}

export async function publicOrAuthenticatedFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(path, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
    throw new Error("Workspace requests must stay on the workspace host.")
  }
  const headers = new Headers(init.headers)
  const token = await getAccessToken()
  if (token) headers.set("authorization", `Bearer ${token}`)
  return fetch(url, { ...init, headers, credentials: "same-origin" })
}

export async function authenticatedFetch(
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const url = new URL(path, window.location.origin)
  if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/")) {
    throw new Error("Workspace requests must stay on the workspace host.")
  }
  const scope = accountRequests
  const headers = new Headers(init.headers)
  if (client) {
    const user = client.currentUser
    if (!user) throw new Error("Sign in to continue.")
    const token = await user.getIdToken()
    headers.set("authorization", `Bearer ${token}`)
  }
  scope.signal.throwIfAborted()
  const response = await fetch(url, {
    ...init,
    headers,
    credentials: "same-origin",
    signal: init.signal
      ? AbortSignal.any([init.signal, scope.signal])
      : scope.signal,
  })
  if (client && response.status === 401) {
    window.dispatchEvent(new Event("workspace-auth-expired"))
  }
  return response
}

export class HostApiError extends Error {
  status: number
  payload: Record<string, unknown>

  constructor(message: string, status: number, payload: Record<string, unknown>) {
    super(message)
    this.name = "HostApiError"
    this.status = status
    this.payload = payload
  }
}

export async function hostRequest<T>(path: string, options: {
  method?: "GET" | "POST" | "PUT" | "DELETE"
  body?: unknown
  signal?: AbortSignal
} = {}): Promise<T> {
  const response = await authenticatedFetch(`/api${path}`, {
    method: options.method || "GET",
    headers: options.body === undefined ? undefined : { "content-type": "application/json" },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal,
    credentials: "same-origin",
  })
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>
  if (!response.ok) {
    const detail = [payload.error, ...(Array.isArray(payload.issues) ? payload.issues : [])]
      .filter((value): value is string => typeof value === "string")
      .join(" ")
    throw new HostApiError(detail || "The workspace could not complete that request.", response.status, payload)
  }
  return payload as T
}
