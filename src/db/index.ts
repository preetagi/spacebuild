import pg from "pg";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import * as schema from "./schema.js";

const { Pool } = pg;

export type CloudSqlDb = NodePgDatabase<typeof schema>;

let sharedPool: pg.Pool | null = null;
let sharedDb: CloudSqlDb | null = null;

export function isCloudSqlConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    String(env.SQL_HOST || "").trim() &&
      String(env.SQL_DB_NAME || "").trim() &&
      String(env.SQL_USER || "").trim()
  );
}

export function getCloudSqlPool(env: NodeJS.ProcessEnv = process.env): pg.Pool | null {
  if (!isCloudSqlConfigured(env)) {
    return null;
  }
  if (!sharedPool) {
    sharedPool = new Pool({
      host: env.SQL_HOST,
      user: env.SQL_USER,
      password: env.SQL_PASSWORD,
      database: env.SQL_DB_NAME,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 15000,
    });

    sharedPool.on("error", (err: Error) => {
      console.error("[CloudSQL] Unexpected idle client error:", err.message);
    });
  }
  return sharedPool;
}

export function getCloudSqlDb(env: NodeJS.ProcessEnv = process.env): CloudSqlDb | null {
  const pool = getCloudSqlPool(env);
  if (!pool) return null;
  if (!sharedDb) {
    sharedDb = drizzle(pool, { schema });
  }
  return sharedDb;
}

export async function closeCloudSqlPool(): Promise<void> {
  if (sharedPool) {
    const toClose = sharedPool;
    sharedPool = null;
    sharedDb = null;
    await toClose.end();
  }
}

export { schema };
