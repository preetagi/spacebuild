import { EventEmitter } from 'node:events';

const CHANNEL_IDENT_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;

/**
 * Single-connection-per-instance PostgreSQL LISTEN/NOTIFY fan-out bus.
 *
 * Guarantees at most 1 dedicated DB client (`pool.connect()`) per Cloud Run
 * instance regardless of how many concurrent SSE clients subscribe.
 */
export function createPgNotifyFanout({
  pool = null,
  dedicatedClientFactory = null,
  channel = 'space_events',
  reconnectDelayMs = 500,
} = {}) {
  if (!CHANNEL_IDENT_RE.test(String(channel))) {
    throw new Error(`Invalid LISTEN channel name: "${channel}"`);
  }

  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);

  let activeClient = null;
  let connectingPromise = null;
  let reconnectTimer = null;
  let reconnectAttempt = 0;
  let closed = false;
  let subscriberCount = 0;
  let isListening = false;

  function scheduleReconnect() {
    if (closed || (!pool && !dedicatedClientFactory) || reconnectTimer) return;
    const delay = Math.min(30_000, Math.max(25, reconnectDelayMs) * Math.pow(2, reconnectAttempt));
    reconnectAttempt = Math.min(reconnectAttempt + 1, 6);
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!closed) {
        void ensureListening().catch(() => {});
      }
    }, delay);
    if (typeof reconnectTimer.unref === 'function') {
      reconnectTimer.unref();
    }
  }

  function releaseClient(client, destroy = false) {
    if (!client) return;
    try {
      client.removeAllListeners?.('notification');
      client.removeAllListeners?.('error');
      client.removeAllListeners?.('end');
    } catch {
      // ignore listener cleanup errors
    }
    if (typeof client.release === 'function') {
      try {
        client.release(destroy);
      } catch {
        try {
          client.release();
        } catch {
          // ignore
        }
      }
    } else if (typeof client.end === 'function') {
      void Promise.resolve(client.end()).catch(() => {});
    }
  }

  function emitPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    const spaceId = typeof payload.spaceId === 'string' ? payload.spaceId : null;
    if (!spaceId) return;
    const eventSeq = payload.eventSeq !== undefined ? Number(payload.eventSeq) : undefined;
    const normalized = { spaceId, ...(Number.isFinite(eventSeq) ? { eventSeq } : {}) };
    emitter.emit(`space:${spaceId}`, normalized);
    emitter.emit('*', normalized);
  }

  async function ensureListening() {
    if (closed || (!dedicatedClientFactory && typeof pool?.connect !== 'function')) return null;
    if (activeClient && isListening) return activeClient;
    if (connectingPromise) return connectingPromise;

    connectingPromise = (async () => {
      let client = null;
      try {
        client = dedicatedClientFactory ? await dedicatedClientFactory() : await pool.connect();
        if (dedicatedClientFactory && client) await client.connect();
        if (closed) {
          releaseClient(client);
          return null;
        }

        const onNotification = (msg) => {
          if (!msg || (msg.channel && msg.channel !== channel)) return;
          if (!msg.payload) return;
          try {
            const parsed = JSON.parse(msg.payload);
            emitPayload(parsed);
          } catch {
            // ignore malformed notification payloads
          }
        };

        const onClientDrop = () => {
          if (activeClient === client) {
            activeClient = null;
            isListening = false;
          }
          releaseClient(client, true);
          scheduleReconnect();
        };

        client.on('notification', onNotification);
        client.on('error', onClientDrop);
        client.on('end', onClientDrop);

        await client.query(`LISTEN "${channel}"`);
        if (closed) {
          isListening = false;
          await client.query(`UNLISTEN "${channel}"`).catch(() => {});
          releaseClient(client);
          return null;
        }

        activeClient = client;
        isListening = true;
        reconnectAttempt = 0;
        return activeClient;
      } catch {
        if (client) {
          releaseClient(client, true);
        }
        activeClient = null;
        isListening = false;
        scheduleReconnect();
        return null;
      } finally {
        connectingPromise = null;
      }
    })();

    return connectingPromise;
  }

  if (dedicatedClientFactory || (pool && typeof pool.connect === 'function')) {
    void ensureListening().catch(() => {});
  }

  /**
   * Subscribes to wakeups for a specific `spaceId` (or `'*'` for all Spaces).
   * Returns an idempotent `unsubscribe()` function.
   */
  function subscribe(spaceId, listener) {
    if (typeof listener !== 'function') {
      return () => {};
    }
    const topic = !spaceId || spaceId === '*' ? '*' : `space:${spaceId}`;
    emitter.on(topic, listener);
    subscriberCount += 1;

    if ((dedicatedClientFactory || pool) && !closed && !activeClient && !connectingPromise) {
      void ensureListening().catch(() => {});
    }

    let active = true;
    return () => {
      if (!active) return;
      active = false;
      emitter.off(topic, listener);
      subscriberCount = Math.max(0, subscriberCount - 1);
    };
  }

  /**
   * Immediately notifies local in-process subscribers without requiring Postgres.
   */
  function publishLocal({ spaceId, eventSeq } = {}) {
    if (closed) return;
    emitPayload({ spaceId, eventSeq });
  }

  /**
   * Returns connection and subscriber telemetry for health checks and concurrency proofs.
   */
  function getStats() {
    return {
      activeListenConnections: activeClient && isListening ? 1 : 0,
      subscriberCount,
    };
  }

  /**
   * Cleanly unlistens, releases the dedicated DB client, and removes all subscribers.
   */
  async function close() {
    if (closed) return;
    closed = true;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (connectingPromise) {
      await connectingPromise.catch(() => {});
    }
    const client = activeClient;
    activeClient = null;
    isListening = false;
    if (client) {
      try {
        await client.query(`UNLISTEN "${channel}"`);
      } catch {
        // ignore unlisten failure on closing client
      }
      releaseClient(client);
    }
    emitter.removeAllListeners();
    subscriberCount = 0;
  }

  return {
    subscribe,
    publishLocal,
    ensureListening,
    getStats,
    close,
  };
}

/** EventFanoutProvider: subscribe(spaceId, fn), publishLocal(event), getStats(), close(). */
export function createEventFanout({
  mode = process.env.PETRI_FANOUT_PROVIDER || 'pg_notify',
  pool = null,
  dedicatedClientFactory = null,
  channel = 'space_events',
  externalAdapter = null,
} = {}) {
  if (mode === 'pg_notify') return createPgNotifyFanout({ pool, dedicatedClientFactory, channel });
  if (!externalAdapter || typeof externalAdapter.subscribeSpace !== 'function' || typeof externalAdapter.publishSpace !== 'function') {
    throw new Error(`Fanout provider "${mode}" requires subscribeSpace and publishSpace.`);
  }
  const emitter = new EventEmitter();
  emitter.setMaxListeners(0);
  const topics = new Map();
  let subscriberCount = 0;
  let closed = false;

  function subscribe(spaceId, fn) {
    if (closed || typeof fn !== 'function') return () => {};
    const key = String(spaceId || '*');
    let topic = topics.get(key);
    if (!topic) {
      const unsubscribeRemote = externalAdapter.subscribeSpace(key === '*' ? '*' : `space:${key}`, (payload) => {
        if (!closed && (key === '*' || payload?.spaceId === key)) emitter.emit(key, payload);
      });
      topic = { count: 0, unsubscribeRemote };
      topics.set(key, topic);
    }
    topic.count += 1;
    subscriberCount += 1;
    emitter.on(key, fn);
    let active = true;
    return () => {
      if (!active) return;
      active = false;
      emitter.off(key, fn);
      subscriberCount -= 1;
      topic.count -= 1;
      if (topic.count === 0) {
        topic.unsubscribeRemote?.();
        topics.delete(key);
      }
    };
  }

  function publishLocal({ spaceId, eventSeq } = {}) {
    if (closed || !spaceId) return;
    const payload = { spaceId, eventSeq };
    emitter.emit(String(spaceId), payload);
    emitter.emit('*', payload);
    void Promise.resolve(externalAdapter.publishSpace(`space:${spaceId}`, payload)).catch(() => {});
  }

  async function close() {
    if (closed) return;
    closed = true;
    for (const topic of topics.values()) topic.unsubscribeRemote?.();
    topics.clear();
    emitter.removeAllListeners();
    subscriberCount = 0;
    await externalAdapter.close?.();
  }

  return { subscribe, publishLocal, getStats: () => ({ activeListenConnections: 0, subscriberCount }), close };
}
