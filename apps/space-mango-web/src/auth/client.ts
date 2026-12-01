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
