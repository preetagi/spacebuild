import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { getCloudSqlDb } from "./index.js";
import { users } from "./schema.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class DatabaseError extends Error {
  readonly statusCode: number;
  readonly publicMessage: string;

  constructor(statusCode: number, publicMessage: string, cause?: unknown) {
    super(publicMessage);
    this.name = "DatabaseError";
    this.statusCode = statusCode;
    this.publicMessage = publicMessage;
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

export function normalizeActorUuid(rawId: string): string {
  const trimmed = String(rawId || "").trim();
  if (UUID_RE.test(trimmed)) return trimmed.toLowerCase();
  const hex = crypto
    .createHash("sha256")
    .update(`space-mango-actor:v1:${trimmed}`)
    .digest("hex")
    .slice(0, 32)
    .split("");
  hex[12] = "5";
  hex[16] = ((Number.parseInt(hex[16], 16) & 0x3) | 0x8).toString(16);
  const h = hex.join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export function sanitizeDatabaseError(err: unknown, context = "database operation"): DatabaseError {
  if (err instanceof DatabaseError) return err;
  const pgErr = err as { code?: string; message?: string } | null;
  console.error(`[CloudSQL] Error during ${context}:`, pgErr?.code || "UNKNOWN", pgErr?.message || err);

  switch (pgErr?.code) {
    case "23505":
      return new DatabaseError(409, "A record with this unique value already exists.", err);
    case "23503":
      return new DatabaseError(400, "Referenced record does not exist.", err);
    case "23502":
    case "22P02":
      return new DatabaseError(400, "Invalid input supplied for this request.", err);
    case "57P03":
    case "53300":
    case "08006":
    case "08001":
      return new DatabaseError(503, "Database is temporarily starting up. Please try again in a moment.", err);
    default:
      return new DatabaseError(500, "An internal server error occurred. Please try again.", err);
  }
}

export interface SyncedUserRecord {
  id: number;
  uid: string;
  actorUuid: string;
  email: string | null;
  displayName: string | null;
  photoUrl: string | null;
}

export async function getOrCreateUser(params: {
  uid: string;
  email?: string | null;
  displayName?: string | null;
  photoUrl?: string | null;
}): Promise<SyncedUserRecord | null> {
  const db = getCloudSqlDb();
  if (!db) return null;

  const uid = String(params.uid || "").trim();
  if (!uid) {
    throw new DatabaseError(400, "Missing authenticated user identifier.");
  }

  const actorUuid = normalizeActorUuid(uid);
  const email = params.email ? String(params.email).trim().toLowerCase() : null;
  const displayName = params.displayName ? String(params.displayName).trim().slice(0, 120) : null;
  const photoUrl = params.photoUrl ? String(params.photoUrl).trim().slice(0, 1024) : null;

  try {
    const [row] = await db
      .insert(users)
      .values({
        uid,
        actorUuid,
        email,
        displayName,
        photoUrl,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email,
          displayName,
          photoUrl,
          updatedAt: new Date(),
        },
      })
      .returning();

    return row || null;
  } catch (err) {
    throw sanitizeDatabaseError(err, "getOrCreateUser");
  }
}

export async function getUserByUid(uid: string): Promise<SyncedUserRecord | null> {
  const db = getCloudSqlDb();
  if (!db) return null;
  try {
    const [row] = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
    return row || null;
  } catch (err) {
    throw sanitizeDatabaseError(err, "getUserByUid");
  }
}
