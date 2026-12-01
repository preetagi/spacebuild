#!/usr/bin/env node
/**
 * Space Mango — Separately Runnable Personal Nebula Worker (Google Cloud SQL / Cloud Run)
 *
 * Runs from the SAME codebase as the modular host API (`npm run worker`).
 * Claims durable jobs from Cloud SQL `nebula_jobs` with atomic FOR UPDATE SKIP LOCKED,
 * expiring leases, lease-generation fencing, and separate interactive/build/routine lanes.
 */

import 'dotenv/config';
import { getCloudSqlPool as getPool, isCloudSqlConfigured } from '../../dist/db/index.js';
import { createV3PostgresStore } from './modules/v3/postgres-store.js';
import { createNebulaCoreStore } from './modules/nebula-core/store.js';
import { startNebulaWorkerLoop } from './modules/nebula-core/worker-loop.js';

async function main() {
  if (!isCloudSqlConfigured(process.env)) {
    console.error('[NebulaWorker] Google Cloud SQL is not configured (missing SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD).');
    process.exit(1);
  }
  const pool = getPool();
  const spaceStore = createV3PostgresStore({ pool });
  const nebulaStore = createNebulaCoreStore({ pool });

  const worker = startNebulaWorkerLoop({
    spaceStore,
    nebulaStore,
    workerId: process.env.K_REVISION || `cloudrun_worker_${process.pid}`,
    pollIntervalMs: Number(process.env.NEBULA_WORKER_POLL_MS || 1000),
    env: process.env,
  });

  console.log(
    `[NebulaWorker] Started (${worker.workerId}) — totalSlots=${worker.capacity.totalSlots}, interactiveReserved=${worker.capacity.interactiveReservedSlots}, backgroundSlots=${worker.capacity.backgroundSlots}`,
  );

  const shutdown = () => {
    console.log('[NebulaWorker] Shutting down gracefully…');
    worker.stop();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[NebulaWorker] Fatal error:', err);
  process.exit(1);
});
