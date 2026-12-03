#!/usr/bin/env node
/**
 * Space Mango — Separately Runnable Personal Nebula & Petri Worker (Google Cloud SQL / Cloud Run)
 *
 * Runs from the SAME codebase as the modular host API (`npm run worker`).
 * Claims durable jobs from Cloud SQL `nebula_jobs` and Petri transitions from
 * `petri_transitions` with atomic FOR UPDATE SKIP LOCKED, expiring leases,
 * lease-generation fencing, and separate lanes.
 */

import 'dotenv/config';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CatalogOntologyProvider,
  DefaultEntitlementGate,
  PostgresRebacAuthzProvider,
  ReadOnlyConnectorRunner,
  claimTransition,
  createLaneTransitionHandlers,
  executeTransition,
  sweepExpiredTransitions,
} from '@space-mango/petri-kernel';
import { createCloudSqlDedicatedClient, getCloudSqlPool as getPool, isCloudSqlConfigured } from '../../dist/db/index.js';
import { createV3PostgresStore } from './modules/v3/postgres-store.js';
import { createNebulaCoreStore } from './modules/nebula-core/store.js';
import { startNebulaWorkerLoop } from './modules/nebula-core/worker-loop.js';
import { createPetriStoreAdapter } from './modules/petri-runtime/store-adapter.js';
import { createEventFanout } from './modules/petri-runtime/pg-fanout.js';

export const PETRI_WORKER_LANES = ['interactive', 'build', 'compute_paid', 'ontology_paid'];

/**
 * Starts the Petri Net transition worker loop woken by PgNotifyFanout + fallback poll/sweep timers.
 */
export function startPetriWorkerLoop({
  pool = null,
  petriStore = null,
  fanout = null,
  workerId = `petri_worker_${process.pid}`,
  pollIntervalMs = 1000,
  sweepIntervalMs = 1000,
  leaseDurationMs = 30_000,
  env = process.env,
} = {}) {
  const ownsFanout = !fanout;
  const activeFanout =
    fanout ||
    createEventFanout({
      mode: env.PETRI_FANOUT_PROVIDER || 'pg_notify',
      pool,
      dedicatedClientFactory: pool && isCloudSqlConfigured(env) ? () => createCloudSqlDedicatedClient(env) : null,
      channel: env.PETRI_NOTIFY_CHANNEL || 'space_events',
    });

  const store =
    petriStore ||
    createPetriStoreAdapter({
      pool,
      onLocalNotify: (ev) => activeFanout.publishLocal(ev),
    });

  const entitlementGate = new DefaultEntitlementGate({ store });
  const authzProvider = new PostgresRebacAuthzProvider({ store });
  const ontologyProvider = new CatalogOntologyProvider({ store });
  const computeRunner = new ReadOnlyConnectorRunner();
  const registry = createLaneTransitionHandlers(store, {
    entitlementGate,
    authzProvider,
    ontologyProvider,
    computeRunner,
  });

  let stopped = false;
  let draining = false;
  let pendingDrain = false;

  async function tick() {
    if (stopped) return;
    if (draining) {
      pendingDrain = true;
      return;
    }
    draining = true;
    try {
      do {
        pendingDrain = false;
        while (!stopped) {
          const claimed = await claimTransition(store, workerId, PETRI_WORKER_LANES, leaseDurationMs);
          if (!claimed) break;
          await executeTransition(store, claimed, registry, { entitlementGate });
        }
      } while (pendingDrain && !stopped);
    } catch (err) {
      if (!stopped) {
        console.error('[PetriWorker] Tick error:', err?.message || String(err));
      }
    } finally {
      draining = false;
    }
  }

  async function sweep() {
    if (stopped) return;
    try {
      const expired = await sweepExpiredTransitions(store);
      if (expired.length > 0 && !stopped) {
        void tick();
      }
    } catch (err) {
      if (!stopped) {
        console.error('[PetriWorker] Sweep error:', err?.message || String(err));
      }
    }
  }

  const unsubscribe = activeFanout.subscribe('*', () => {
    void tick();
  });

  const pollTimer = setInterval(() => {
    void tick();
  }, Math.max(50, Number(pollIntervalMs) || 1000));
  if (typeof pollTimer.unref === 'function') pollTimer.unref();

  const sweepTimer = setInterval(() => {
    void sweep();
  }, Math.max(50, Number(sweepIntervalMs) || 1000));
  if (typeof sweepTimer.unref === 'function') sweepTimer.unref();

  let pruning = false;
  const retentionMs = Number(env.PETRI_EVENT_RETENTION_MS);
  const pruneTimer = setInterval(() => {
    if (stopped || pruning) return;
    pruning = true;
    void Promise.resolve(store.pruneOldSpaceEvents?.({
      maxAgeMs: Number.isFinite(retentionMs) && retentionMs >= 0 ? retentionMs : 7 * 24 * 3600 * 1000,
    })).catch((err) => {
      if (!stopped) console.error('[PetriWorker] Event prune error:', err?.message || String(err));
    }).finally(() => { pruning = false; });
  }, 60_000);
  if (typeof pruneTimer.unref === 'function') pruneTimer.unref();

  async function stop() {
    if (stopped) return;
    stopped = true;
    clearInterval(pollTimer);
    clearInterval(sweepTimer);
    clearInterval(pruneTimer);
    unsubscribe();
    if (ownsFanout) {
      await activeFanout.close();
    }
  }

  return {
    workerId,
    lanes: PETRI_WORKER_LANES,
    fanout: activeFanout,
    tick,
    sweep,
    stop,
  };
}

/**
 * Starts the lightweight HTTP health probe server for Cloud Run startup/liveness checks.
 */
export function startWorkerHealthServer({
  port = Number(process.env.PORT || 8080),
  host = '0.0.0.0',
  workerId = `worker_${process.pid}`,
  petriLanes = PETRI_WORKER_LANES,
} = {}) {
  const server = createServer((req, res) => {
    const pathname = new URL(req.url || '/', 'http://localhost').pathname;
    if (req.method === 'GET' && (pathname === '/healthz' || pathname === '/api/health')) {
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true, workerId, petriLanes }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: false, error: 'Not found' }));
  });
  server.listen(port, host);
  return server;
}

async function main() {
  if (!isCloudSqlConfigured(process.env)) {
    console.error('[NebulaWorker] Google Cloud SQL is not configured (missing SQL_HOST/SQL_DB_NAME/SQL_USER/SQL_PASSWORD).');
    process.exit(1);
  }
  const pool = getPool();
  const spaceStore = createV3PostgresStore({ pool });
  const nebulaStore = createNebulaCoreStore({ pool });
  const baseWorkerId = process.env.K_REVISION || `cloudrun_worker_${process.pid}`;

  const worker = startNebulaWorkerLoop({
    spaceStore,
    nebulaStore,
    workerId: baseWorkerId,
    pollIntervalMs: Number(process.env.NEBULA_WORKER_POLL_MS || 1000),
    env: process.env,
  });

  const petriWorker =
    process.env.PETRI_KERNEL_V1_ENABLED === '0'
      ? null
      : startPetriWorkerLoop({
          pool,
          workerId: `${baseWorkerId}_petri`,
          pollIntervalMs: Number(process.env.PETRI_WORKER_POLL_MS || 1000),
          sweepIntervalMs: Number(process.env.PETRI_WORKER_SWEEP_MS || 1000),
          env: process.env,
        });

  const port = Number(process.env.PORT || 8080);
  const healthServer = startWorkerHealthServer({
    port,
    workerId: worker.workerId,
    petriLanes: petriWorker ? petriWorker.lanes : [],
  });

  console.log(
    `[NebulaWorker] Started (${worker.workerId}) — port=${port}, totalSlots=${worker.capacity.totalSlots}, interactiveReserved=${worker.capacity.interactiveReservedSlots}, backgroundSlots=${worker.capacity.backgroundSlots}${petriWorker ? `, petriLanes=${petriWorker.lanes.join(',')}` : ''}`,
  );

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log('[NebulaWorker] Shutting down gracefully…');
    worker.stop();
    if (petriWorker) {
      await petriWorker.stop().catch(() => {});
    }
    await new Promise((resolveClose) => {
      healthServer.close(() => resolveClose());
      healthServer.closeIdleConnections?.();
    });
    process.exit(0);
  };
  process.on('SIGINT', () => {
    void shutdown();
  });
  process.on('SIGTERM', () => {
    void shutdown();
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('[NebulaWorker] Fatal error:', err);
    process.exit(1);
  });
}
