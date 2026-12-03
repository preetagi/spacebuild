import type { Timestamp, Unsubscribe } from "firebase/firestore"

type RealtimeFirebaseRuntime = {
  firestore: typeof import("firebase/firestore")
  firebase: typeof import("@/lib/firebase")
}

let realtimeFirebaseRuntimePromise: Promise<RealtimeFirebaseRuntime> | null = null

/** Lazily loads Firestore and Firebase client modules only when realtime starts. */
function loadRealtimeFirebaseRuntime(): Promise<RealtimeFirebaseRuntime> {
  if (!realtimeFirebaseRuntimePromise) {
    realtimeFirebaseRuntimePromise = Promise.all([
      import("firebase/firestore"),
      import("@/lib/firebase"),
    ])
      .then(([firestore, firebase]) => ({ firestore, firebase }))
      .catch((err) => {
        realtimeFirebaseRuntimePromise = null
        throw err
      })
  }
  return realtimeFirebaseRuntimePromise
}

export type PresenceMember = {
  userId: string
  name: string
  avatarInitials: string
}

export type ViewportState = {
  userId: string
  focusedCardId?: string | null
  activeViewMap?: Record<string, string>
}

export type SpaceRealtimeSubscription = {
  broadcastDataChange: (reason: string) => void
  broadcastViewport: (state: Omit<ViewportState, "userId">) => void
  unsubscribe: () => void
}

const PRESENCE_TTL_MS = 2 * 60 * 1000
const HEARTBEAT_INTERVAL_MS = 45 * 1000
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/

function sanitizeDisplayName(raw: string): string {
  const cleaned = String(raw || "Collaborator").trim().slice(0, 80)
  return cleaned || "Collaborator"
}

function sanitizeInitials(raw: string): string {
  const cleaned = String(raw || "CO").trim().toUpperCase().slice(0, 4)
  return cleaned || "CO"
}

function sanitizeViewMap(input?: Record<string, string>): Record<string, string> {
  if (!input || typeof input !== "object") return {}
  const entries = Object.entries(input).slice(0, 30)
  const out: Record<string, string> = {}
  for (const [k, v] of entries) {
    if (typeof k === "string" && typeof v === "string") {
      out[k.slice(0, 128)] = v.slice(0, 128)
    }
  }
  return out
}

async function ensureRoomMembership(
  spaceId: string,
  uid: string,
  runtime: RealtimeFirebaseRuntime,
): Promise<boolean> {
  const {
    firestore: { arrayUnion, doc, getDoc, serverTimestamp, setDoc, updateDoc },
    firebase: { firestoreDb, handleFirestoreError, OperationType },
  } = runtime
  const roomPath = `spaceRooms/${spaceId}`
  const roomRef = doc(firestoreDb, "spaceRooms", spaceId)

  try {
    const snap = await getDoc(roomRef)
    if (!snap.exists()) {
      await setDoc(roomRef, {
        spaceId,
        ownerUid: uid,
        memberUids: [uid],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      return true
    }

    const data = snap.data() as { ownerUid?: string; memberUids?: string[] } | undefined
    const members = Array.isArray(data?.memberUids) ? data.memberUids : []
    if (data?.ownerUid === uid || members.includes(uid)) {
      return true
    }

    if (members.length < 50) {
      await updateDoc(roomRef, {
        memberUids: arrayUnion(uid),
        updatedAt: serverTimestamp(),
      })
      return true
    }
    return false
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, roomPath)
    return false
  }
}

export async function subscribeToSpaceChannel(
  spaceId: string,
  user: PresenceMember,
  handlers: {
    onDataChanged?: (reason: string) => void
    onPresenceSync?: (online: PresenceMember[]) => void
    onViewTogetherMove?: (viewport: ViewportState) => void
  },
): Promise<SpaceRealtimeSubscription> {
  const noop: SpaceRealtimeSubscription = {
    broadcastDataChange: () => {},
    broadcastViewport: () => {},
    unsubscribe: () => {},
  }

  if (!spaceId || !SAFE_ID_RE.test(spaceId)) {
    return noop
  }

  const runtime = await loadRealtimeFirebaseRuntime()
  const {
    firestore: {
      addDoc,
      collection,
      deleteDoc,
      doc,
      limit,
      onSnapshot,
      orderBy,
      query,
      serverTimestamp,
      setDoc,
    },
    firebase: { firebaseAuth, firestoreDb, handleFirestoreError, OperationType },
  } = runtime

  const currentUser = firebaseAuth.currentUser
  if (!currentUser) {
    return noop
  }
  if (!currentUser.emailVerified) {
    return noop
  }

  const uid = currentUser.uid
  const canWrite = currentUser.emailVerified
  const joined = await ensureRoomMembership(spaceId, uid, runtime)
  if (!joined) {
    return noop
  }

  let disposed = false
  const unsubscribers: Unsubscribe[] = []
  const seenSignalIds = new Set<string>()
  let signalsInitialized = false

  const displayName = sanitizeDisplayName(user.name || currentUser.displayName || "Collaborator")
  const avatarInitials = sanitizeInitials(user.avatarInitials)
  const presenceDocRef = doc(firestoreDb, "spaceRooms", spaceId, "presence", uid)
  const viewportDocRef = doc(firestoreDb, "spaceRooms", spaceId, "viewports", uid)

  const writePresenceHeartbeat = async () => {
    if (disposed || !canWrite) return
    try {
      await setDoc(presenceDocRef, {
        userId: uid,
        displayName,
        avatarInitials,
        active: true,
        lastSeenAt: serverTimestamp(),
      })
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `spaceRooms/${spaceId}/presence/${uid}`,
      )
    }
  }

  void writePresenceHeartbeat()
  const heartbeatTimer = window.setInterval(() => {
    void writePresenceHeartbeat()
  }, HEARTBEAT_INTERVAL_MS)

  const presenceColRef = collection(firestoreDb, "spaceRooms", spaceId, "presence")
  unsubscribers.push(
    onSnapshot(
      presenceColRef,
      (snapshot) => {
        if (disposed) return
        const cutoffMs = Date.now() - PRESENCE_TTL_MS
        const online: PresenceMember[] = []
        const seen = new Set<string>()
        for (const docSnap of snapshot.docs) {
          const data = docSnap.data() as {
            userId?: string
            displayName?: string
            avatarInitials?: string
            active?: boolean
            lastSeenAt?: Timestamp | null
          }
          if (!data?.active || !data.userId || seen.has(data.userId)) continue
          const lastSeenMs =
            data.lastSeenAt && typeof data.lastSeenAt.toMillis === "function"
              ? data.lastSeenAt.toMillis()
              : Date.now()
          if (lastSeenMs < cutoffMs) continue
          seen.add(data.userId)
          online.push({
            userId: data.userId,
            name: data.displayName || "Collaborator",
            avatarInitials: data.avatarInitials || "CO",
          })
        }
        handlers.onPresenceSync?.(online)
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `spaceRooms/${spaceId}/presence`,
        )
      },
    ),
  )

  const viewportsColRef = collection(firestoreDb, "spaceRooms", spaceId, "viewports")
  unsubscribers.push(
    onSnapshot(
      viewportsColRef,
      (snapshot) => {
        if (disposed) return
        for (const change of snapshot.docChanges()) {
          if (change.type === "removed") continue
          const data = change.doc.data() as {
            userId?: string
            focusedCardId?: string
            activeViewMap?: Record<string, string>
          }
          if (data?.userId && data.userId !== uid) {
            handlers.onViewTogetherMove?.({
              userId: data.userId,
              focusedCardId: data.focusedCardId || null,
              activeViewMap: data.activeViewMap || {},
            })
          }
        }
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `spaceRooms/${spaceId}/viewports`,
        )
      },
    ),
  )

  const signalsColRef = collection(firestoreDb, "spaceRooms", spaceId, "signals")
  const recentSignalsQuery = query(
    signalsColRef,
    orderBy("createdAt", "desc"),
    limit(10),
  )
  unsubscribers.push(
    onSnapshot(
      recentSignalsQuery,
      (snapshot) => {
        if (disposed) return
        if (!signalsInitialized) {
          for (const d of snapshot.docs) seenSignalIds.add(d.id)
          signalsInitialized = true
          return
        }
        for (const change of snapshot.docChanges()) {
          if (change.type !== "added") continue
          if (seenSignalIds.has(change.doc.id)) continue
          seenSignalIds.add(change.doc.id)
          const data = change.doc.data() as { senderUid?: string; reason?: string }
          if (data?.senderUid && data.senderUid !== uid) {
            handlers.onDataChanged?.(
              typeof data.reason === "string" && data.reason ? data.reason : "update",
            )
          }
        }
      },
      (error) => {
        handleFirestoreError(
          error,
          OperationType.LIST,
          `spaceRooms/${spaceId}/signals`,
        )
      },
    ),
  )

  return {
    broadcastDataChange: (reason: string) => {
      if (disposed || !canWrite) return
      const safeReason = String(reason || "update").trim().slice(0, 64) || "update"
      void addDoc(signalsColRef, {
        senderUid: uid,
        reason: safeReason,
        createdAt: serverTimestamp(),
      }).catch((error) => {
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `spaceRooms/${spaceId}/signals`,
        )
      })
    },
    broadcastViewport: (state) => {
      if (disposed || !canWrite) return
      void setDoc(viewportDocRef, {
        userId: uid,
        focusedCardId: String(state.focusedCardId || "").slice(0, 128),
        activeViewMap: sanitizeViewMap(state.activeViewMap),
        updatedAt: serverTimestamp(),
      }).catch((error) => {
        handleFirestoreError(
          error,
          OperationType.WRITE,
          `spaceRooms/${spaceId}/viewports/${uid}`,
        )
      })
    },
    unsubscribe: () => {
      if (disposed) return
      disposed = true
      window.clearInterval(heartbeatTimer)
      for (const unsub of unsubscribers) {
        try {
          unsub()
        } catch {
          // Ignore teardown error
        }
      }
      if (canWrite) {
        void deleteDoc(presenceDocRef).catch(() => {
          // Non-fatal cleanup on unmount
        })
      }
    },
  }
}
