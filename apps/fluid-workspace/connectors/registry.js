import { createHash } from 'node:crypto';

/**
 * Settings catalog for the provider adapters supported by the workspace.
 * Connection state and credentials stay scoped to the verified user.
 */
export const CONNECTOR_CATALOG = Object.freeze([
  { id: 'google', name: 'Google Workspace', category: 'Productivity', description: 'Google Calendar and Google Tasks.', adapter: 'ready' },
  { id: 'slack', name: 'Slack', category: 'Communication', description: 'List conversations available to your account.', adapter: 'ready' },
  { id: 'notion', name: 'Notion', category: 'Productivity', description: 'Search pages shared with the Notion integration.', adapter: 'ready' },
  { id: 'github', name: 'GitHub', category: 'Development', description: 'List public repositories.', adapter: 'ready' },
  { id: 'microsoft-365', name: 'Microsoft 365', category: 'Productivity', description: 'Read your Outlook calendar.', adapter: 'ready' },
  { id: 'google-drive', name: 'Google Drive', category: 'Files', description: 'List file metadata you can access.', adapter: 'ready' },
  { id: 'dropbox', name: 'Dropbox', category: 'Files', description: 'List file and folder metadata.', adapter: 'ready' },
  { id: 'linear', name: 'Linear', category: 'Development', description: 'List issues available to your account.', adapter: 'ready' },
  { id: 'trello', name: 'Trello', category: 'Productivity', description: 'List your open boards.', adapter: 'ready' },
  { id: 'jira', name: 'Jira', category: 'Development', description: 'Search issues in your selected Jira site.', adapter: 'ready' },
  { id: 'airtable', name: 'Airtable', category: 'Productivity', description: 'List bases available to your account.', adapter: 'ready' },
  { id: 'hubspot', name: 'HubSpot', category: 'Sales', description: 'Read contacts in your HubSpot account.', adapter: 'ready' },
  { id: 'zoom', name: 'Zoom', category: 'Communication', description: 'List meetings available to your account.', adapter: 'ready' },
]);

const CATALOG_BY_ID = new Map(CONNECTOR_CATALOG.map((entry) => [entry.id, entry]));
const SAFE_STATES = new Set(['adapter_required', 'setup_required', 'ready', 'connected']);

function connectorError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

/**
 * This key must be derived from the authenticated principal supplied by the
 * host after identity verification. Never accept an actor ID from request JSON.
 */
export function connectorActorKey(principal) {
  if (!principal || typeof principal.issuer !== 'string' || !principal.issuer || typeof principal.subject !== 'string' || !principal.subject) {
    throw connectorError('A verified account is required to access connectors.', 401, 'AUTH_REQUIRED');
  }
  return createHash('sha256').update(`${principal.issuer}\u0000${principal.subject}`).digest('hex');
}

function safeCapabilities(value) {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((item) => typeof item === 'string' && /^[a-z][a-z0-9_.:-]{0,79}$/i.test(item)))].sort();
}

/** Whitelist public connection state; never spread an adapter status object. */
export function serializeConnectorStatus(entry, adapter) {
  const raw = adapter?.status?.() || {};
  const configured = raw.configured === true;
  const connected = configured && raw.connected === true;
  const state = !adapter ? 'adapter_required' : !configured ? 'setup_required' : connected ? 'connected' : 'ready';
  return {
    id: entry.id,
    name: entry.name,
    category: entry.category,
    description: entry.description,
    state: SAFE_STATES.has(state) ? state : 'adapter_required',
    statusMessage: state === 'adapter_required'
      ? 'An adapter for this service is not available yet.'
      : state === 'setup_required'
        ? typeof raw.setupMessage === 'string' ? raw.setupMessage.slice(0, 300) : `${entry.name} setup is needed. Configure its OAuth credentials and exact callback URL on the host.`
        : state === 'connected'
          ? 'Connected for your account.'
          : 'Ready to connect with your account.',
    configured,
    connected,
    connectable: Boolean(adapter && configured && !connected && (typeof adapter.connect === 'function' || typeof adapter.createAuthorizationUrl === 'function')),
    capabilities: connected ? safeCapabilities(raw.capabilities) : [],
    authorizationScope: 'user',
    credentialsShared: false,
  };
}

/**
 * Per-verified-actor adapter instances. An app collaborator obtains their own
 * provider instance; this pool has no API for reading another actor's token or
 * borrowing the app owner's connector.
 */
export function createActorScopedConnectorPool({ adapterFactory, adapterIds = ['google'] } = {}) {
  if (typeof adapterFactory !== 'function') throw new TypeError('An adapter factory is required.');
  const enabledIds = new Set(adapterIds);
  for (const id of enabledIds) {
    if (!CATALOG_BY_ID.has(id)) throw new TypeError(`Unknown connector adapter: ${id}`);
  }
  const instances = new Map();

  function getAdapter(principal, connectorId) {
    const entry = CATALOG_BY_ID.get(connectorId);
    if (!entry) throw connectorError('This connector is not in the catalog.', 404, 'CONNECTOR_NOT_FOUND');
    if (!enabledIds.has(connectorId)) throw connectorError('This connector does not have an adapter yet.', 501, 'CONNECTOR_ADAPTER_REQUIRED');
    const actorKey = connectorActorKey(principal);
    let byConnector = instances.get(actorKey);
    if (!byConnector) { byConnector = new Map(); instances.set(actorKey, byConnector); }
    if (!byConnector.has(connectorId)) byConnector.set(connectorId, adapterFactory(connectorId, actorKey));
    return byConnector.get(connectorId);
  }

  return Object.freeze({
    // Host-only access for the existing agent/action runtime. This is not an
    // HTTP response and always re-derives its key from the verified principal.
    adapter(principal, connectorId) {
      return getAdapter(principal, connectorId);
    },
    clear(principal) {
      const actorKey = connectorActorKey(principal);
      const byConnector = instances.get(actorKey);
      if (!byConnector) return;
      for (const adapter of byConnector.values()) adapter.clearLocal?.();
      instances.delete(actorKey);
    },
    list(principal) {
      connectorActorKey(principal);
      return CONNECTOR_CATALOG.map((entry) => serializeConnectorStatus(entry, enabledIds.has(entry.id) ? getAdapter(principal, entry.id) : null));
    },
    status(principal, connectorId) {
      const entry = CATALOG_BY_ID.get(connectorId);
      if (!entry) throw connectorError('This connector is not in the catalog.', 404, 'CONNECTOR_NOT_FOUND');
      return serializeConnectorStatus(entry, enabledIds.has(connectorId) ? getAdapter(principal, connectorId) : null);
    },
    async connect(principal, connectorId) {
      const adapter = getAdapter(principal, connectorId);
      const state = serializeConnectorStatus(CATALOG_BY_ID.get(connectorId), adapter);
      if (!state.configured) throw connectorError('Connector OAuth is not configured for this workspace.', 503, 'CONNECTOR_NOT_CONFIGURED');
      if (state.connected) return state;
      if (typeof adapter.connect === 'function') return adapter.connect();
      if (typeof adapter.createAuthorizationUrl === 'function') return { url: adapter.createAuthorizationUrl() };
      throw connectorError('This connector cannot start authorization yet.', 501, 'CONNECTOR_ADAPTER_REQUIRED');
    },
    async disconnect(principal, connectorId) {
      const adapter = getAdapter(principal, connectorId);
      if (typeof adapter.disconnect !== 'function') throw connectorError('This connector cannot disconnect yet.', 501, 'CONNECTOR_ADAPTER_REQUIRED');
      await adapter.disconnect();
      return serializeConnectorStatus(CATALOG_BY_ID.get(connectorId), adapter);
    },
    capabilities(principal, connectorId) {
      const entry = CATALOG_BY_ID.get(connectorId);
      if (!entry) throw connectorError('This connector is not in the catalog.', 404, 'CONNECTOR_NOT_FOUND');
      return this.status(principal, connectorId).capabilities;
    },
  });
}
