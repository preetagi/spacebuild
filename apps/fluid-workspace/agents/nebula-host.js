import { createNebulaAgent, nebulaActorKey } from './nebula-agent.js';

/**
 * Compose Nebula with host-owned app, connector, and bridge services.
 * Every service receives the verified principal passed by the HTTP host; this
 * module deliberately does not infer identity or accept an actor from the body.
 *
 * `apps` contract:
 *   search({ principal, query, limit }) -> metadata entries
 *   load({ principal, appId }) -> full host app state or null
 *   read({ principal, appId, entity, limit, consentId }) -> rows
 * `bridges` contract:
 *   propose({ principal, source, target, sourceEntity, targetEntity, fieldMap })
 *   confirm({ principal, confirmationId }) -> exact, user-scoped confirmation or null
 *   execute({ principal, confirmation }) -> result
 *
 * Confirmation IDs and data-read grants must be minted, persisted, and checked
 * by the host UI/service, never accepted as authorization from model output.
 */
export function createNebulaHost({
  env = process.env,
  apiKey,
  modelCall,
  fetchImpl,
  apps = {},
  bridges = {},
  connectorPool,
  publicData = {},
  delegateThinkingAgent,
} = {}) {
  const tools = {
    async searchAccessibleApps({ principal, query, limit }) {
      if (typeof apps.search !== 'function') return [];
      return apps.search({ principal, query, limit, metadataOnly: true });
    },
    async loadAccessibleApp({ principal, appId }) {
      if (typeof apps.load !== 'function') return null;
      const app = await apps.load({ principal, appId });
      if (!app || String(app.id || app.appId || '') !== appId) return null;
      return app;
    },
    async readAppData({ principal, appId, entity, limit, consentId }) {
      if (typeof apps.read !== 'function') throw Object.assign(new Error('App data recovery is unavailable.'), { status: 503, code: 'NEBULA_DATA_TOOL_UNAVAILABLE' });
      // Recheck ownership/access at read time and verify entity exists in the
      // loaded active schema before delegating to storage.
      const app = await tools.loadAccessibleApp({ principal, appId });
      const revisionId = app?.document?.branches?.[app?.document?.defaultBranch];
      const entities = Array.isArray(app?.entities) ? app.entities
        : Array.isArray(app?.entitiesByRevision?.[revisionId]) ? app.entitiesByRevision[revisionId]
          : Array.isArray(app?.entitiesByRevision) ? app.entitiesByRevision : [];
      const entityNames = entities.map((item) => typeof item === 'string' ? item : item?.name).filter(Boolean);
      if (!app || !entityNames.includes(entity)) throw Object.assign(new Error('That app or data collection is no longer available to this user.'), { status: 404, code: 'NEBULA_APP_NOT_ACCESSIBLE' });
      return apps.read({ principal, appId, entity, limit, consentId });
    },
    async getConnectorCapabilities({ principal }) {
      if (!connectorPool) return [];
      return connectorPool.list(principal).map((connector) => ({
        id: connector.id,
        name: connector.name,
        connected: connector.connected === true,
        capabilities: connector.capabilities || [],
      }));
    },
    async getHackerNewsTopStories({ limit }) {
      if (typeof publicData.getHackerNewsTopStories !== 'function') throw Object.assign(new Error('Public Hacker News data is unavailable.'), { status: 503, code: 'NEBULA_PUBLIC_DATA_UNAVAILABLE' });
      return publicData.getHackerNewsTopStories({ limit });
    },
    async proposeDataBridge({ principal, source, target, sourceEntity, targetEntity, fieldMap }) {
      if (typeof bridges.propose !== 'function') throw Object.assign(new Error('Cross-app transfer proposals are unavailable.'), { status: 503, code: 'NEBULA_BRIDGE_UNAVAILABLE' });
      // Host proposal service receives app states so it can validate fields;
      // it must return only proposal metadata (never sample/record values).
      return bridges.propose({ principal, source, target, sourceEntity, targetEntity, fieldMap });
    },
    async consumeBridgeConfirmation({ principal, userKey, confirmationId }) {
      if (typeof bridges.confirm !== 'function') return null;
      const confirmed = await bridges.confirm({ principal, confirmationId });
      if (!confirmed || confirmed.confirmationId !== confirmationId) return null;
      // `bridges.confirm` must query by principal + token. The host derives
      // the actor key itself so callers cannot forge or omit the owner check.
      return { ...confirmed, userKey: nebulaActorKey(principal) };
    },
    async executeConfirmedDataBridge({ principal, userKey, confirmation }) {
      if (typeof bridges.execute !== 'function') throw Object.assign(new Error('Confirmed app transfers are unavailable.'), { status: 503, code: 'NEBULA_BRIDGE_UNAVAILABLE' });
      if (confirmation.userKey !== userKey) throw Object.assign(new Error('The confirmation belongs to a different user.'), { status: 403, code: 'NEBULA_CONFIRMATION_REQUIRED' });
      return bridges.execute({ principal, confirmation });
    },
  };

  const agent = createNebulaAgent({ env, apiKey, modelCall, fetchImpl, tools, delegateThinkingAgent });
  return Object.freeze({
    model: agent.model,
    async executeConfirmedBridge({ principal, confirmationId, requestId } = {}) {
      return agent.executeConfirmedBridge({ principal, confirmationId, requestId });
    },
    async run({ principal, message, history = [], dataReadConsentIds = {}, confirmedBridgeId, signal, requestId } = {}) {
      return agent.run({
        principal,
        message,
        history,
        signal,
        context: {
          dataReadConsentIds,
          confirmedBridgeId,
          requestId,
        },
      });
    },
  });
}
