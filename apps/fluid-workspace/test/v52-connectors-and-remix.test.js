import assert from 'node:assert/strict';
import test from 'node:test';
import { PassThrough } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import { createV3Router } from '../modules/v3/router.js';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createPostgresSpaceSharingDomain } from '../modules/v3/store/space-sharing.js';
import { execQueryConnector } from '../modules/v3/tools/query-connector.js';
import { createActorScopedConnectorPool } from '../connectors/registry.js';
import { GoogleWorkspaceConnector } from '../google.js';
import { SlackConnector, NotionConnector, LinearConnector } from '../connectors/productivity-adapters.js';
import { DevelopmentProductivityConnector } from '../connectors/dev-productivity-adapters.js';
import { GoogleDriveConnector, Microsoft365Connector } from '../connectors/enterprise-adapters.js';
import { AirtableConnector, HubSpotConnector, ZoomConnector, JiraConnector } from '../connectors/business-adapters.js';

function createInProcessHarness({ store = createV3SpaceStore({ seedSamples: false }), connectorPool = null, resolvePrincipal = null } = {}) {
  const handleV3Request = createV3Router({
    store,
    connectorPool,
    resolvePrincipal,
    resolveActor: (req) => {
      const raw = req.headers['x-space-mango-actor'];
      const id = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
      if (!id) return null;
      return { id, name: id };
    },
  });

  async function dispatchInProcess({ method, path, actor = 'usr_owner', body = null, headers = {} }) {
    const req = new PassThrough();
    req.method = method;
    req.url = path;
    req.headers = {
      ...(actor ? { 'x-space-mango-actor': actor } : {}),
      ...headers,
    };

    const res = new PassThrough();
    res.statusCode = 200;
    res.headers = {};
    res.headersSent = false;
    let resolveHead;
    const headPromise = new Promise((r) => {
      resolveHead = r;
    });
    res.writeHead = (statusCode, hdrs = {}) => {
      res.statusCode = statusCode;
      res.headers = { ...res.headers, ...hdrs };
      res.headersSent = true;
      resolveHead();
      return res;
    };
    res.flushHeaders = () => {
      if (!res.headersSent) {
        res.headersSent = true;
        resolveHead();
      }
    };

    const url = new URL(path, 'http://localhost');
    const routePromise = handleV3Request(req, res, url);

    if (body !== null && body !== undefined) {
      req.end(JSON.stringify(body));
    } else {
      req.end();
    }

    return { req, res, routePromise, headPromise };
  }

  async function requestJson(method, path, { actor = 'usr_owner', body = null, headers = {} } = {}) {
    const { res, routePromise } = await dispatchInProcess({ method, path, actor, body, headers });
    const chunks = [];
    const done = new Promise((resolve, reject) => {
      res.on('data', (c) => chunks.push(c));
      res.on('end', resolve);
      res.on('error', reject);
    });
    await Promise.all([routePromise, done]);
    const raw = Buffer.concat(chunks).toString('utf8');
    return {
      status: res.statusCode,
      json: raw ? JSON.parse(raw) : {},
      headers: res.headers,
    };
  }

  async function openSse(path, { actor = 'usr_owner' } = {}) {
    const { req, res, routePromise, headPromise } = await dispatchInProcess({
      method: 'GET',
      path,
      actor,
      headers: { accept: 'text/event-stream' },
    });
    await Promise.race([headPromise, routePromise]);
    assert.equal(res.statusCode, 200);

    const frames = [];
    const waiters = [];
    let buffer = '';
    res.on('data', (chunk) => {
      buffer += chunk.toString('utf8').replace(/\r\n/g, '\n');
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const part of parts) {
        let event = 'message';
        let id = null;
        const dataLines = [];
        for (const line of part.split('\n')) {
          if (!line || line.startsWith(':')) continue;
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('id:')) id = line.slice(3).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (!dataLines.length) continue;
        const frame = { event, id, data: JSON.parse(dataLines.join('\n')) };
        frames.push(frame);
        for (let i = waiters.length - 1; i >= 0; i -= 1) {
          if (waiters[i].predicate(frame)) {
            const [w] = waiters.splice(i, 1);
            w.resolve(frame);
          }
        }
      }
    });

    return {
      frames,
      waitForFrame(predicate, timeoutMs = 4500) {
        const hit = frames.find(predicate);
        if (hit) return Promise.resolve(hit);
        return new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error(`SSE wait timed out after ${timeoutMs}ms`)), timeoutMs);
          waiters.push({
            predicate,
            resolve: (frame) => {
              clearTimeout(timer);
              resolve(frame);
            },
          });
        });
      },
      close() {
        req.emit('close');
        res.destroy();
      },
    };
  }

  return { store, requestJson, openSse };
}

function buildConnectorTestPool() {
  const env = {
    GOOGLE_OAUTH_CLIENT_ID: 'gid',
    GOOGLE_OAUTH_CLIENT_SECRET: 'gsec',
    SPACE_MANGO_SLACK_CLIENT_ID: 'sid',
    SPACE_MANGO_SLACK_CLIENT_SECRET: 'ssec',
    SPACE_MANGO_NOTION_CLIENT_ID: 'nid',
    SPACE_MANGO_NOTION_CLIENT_SECRET: 'nsec',
    SPACE_MANGO_LINEAR_CLIENT_ID: 'lid',
    SPACE_MANGO_LINEAR_CLIENT_SECRET: 'lsec',
    SPACE_MANGO_GITHUB_CLIENT_ID: 'ghid',
    SPACE_MANGO_GITHUB_CLIENT_SECRET: 'ghsec',
    SPACE_MANGO_DROPBOX_CLIENT_ID: 'dbid',
    SPACE_MANGO_DROPBOX_CLIENT_SECRET: 'dbsec',
    SPACE_MANGO_TRELLO_CLIENT_ID: 'trid',
    SPACE_MANGO_TRELLO_CLIENT_SECRET: 'trsec',
    SPACE_MANGO_GOOGLE_DRIVE_CLIENT_ID: 'gdid',
    SPACE_MANGO_GOOGLE_DRIVE_CLIENT_SECRET: 'gdsec',
    SPACE_MANGO_GOOGLE_DRIVE_REDIRECT_URI: 'http://localhost:8766/oauth/google-drive/callback',
    SPACE_MANGO_MICROSOFT_365_CLIENT_ID: 'msid',
    SPACE_MANGO_MICROSOFT_365_CLIENT_SECRET: 'mssec',
    SPACE_MANGO_MICROSOFT_365_REDIRECT_URI: 'http://localhost:8766/oauth/microsoft-365/callback',
    SPACE_MANGO_AIRTABLE_CLIENT_ID: 'atid',
    SPACE_MANGO_AIRTABLE_CLIENT_SECRET: 'atsec',
    SPACE_MANGO_HUBSPOT_CLIENT_ID: 'hsid',
    SPACE_MANGO_HUBSPOT_CLIENT_SECRET: 'hssec',
    SPACE_MANGO_ZOOM_CLIENT_ID: 'zmid',
    SPACE_MANGO_ZOOM_CLIENT_SECRET: 'zmsec',
    SPACE_MANGO_JIRA_CLIENT_ID: 'jrid',
    SPACE_MANGO_JIRA_CLIENT_SECRET: 'jrsec',
  };

  const jsonResponse = (body) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

  const mockFetch = async (url) => {
    const u = String(url);
    if (u.includes('googleapis.com/calendar')) {
      return jsonResponse({
        items: [{ id: 'evt_1', summary: 'Mango Sync', start: { dateTime: '2026-12-03T09:00:00Z' }, end: { dateTime: '2026-12-03T10:00:00Z' } }],
      });
    }
    if (u.includes('tasks.googleapis.com')) {
      return jsonResponse({ items: [{ id: 'tsk_g1', title: 'Buy Mangoes', status: 'needsAction' }] });
    }
    if (u.includes('slack.com/api/conversations.list')) {
      return jsonResponse({ ok: true, channels: [{ id: 'C1', name: 'general', is_private: false, is_archived: false, num_members: 5 }] });
    }
    if (u.includes('api.notion.com/v1/search')) {
      return jsonResponse({ results: [{ id: 'pg_1', url: 'https://notion.so/pg1', last_edited_time: '2026-12-01T00:00:00Z', properties: { title: { type: 'title', title: [{ plain_text: 'Roadmap' }] } } }] });
    }
    if (u.includes('api.linear.app/graphql')) {
      return jsonResponse({ data: { issues: { nodes: [{ id: 'lin_1', identifier: 'SM-1', title: 'Fix sync', description: '', url: 'https://linear.app/sm-1', updatedAt: '2026-12-01', state: { name: 'Todo' } }] } } });
    }
    if (u.includes('api.github.com/user/repos') || u.includes('api.github.com/users/')) {
      return jsonResponse([{ id: 101, name: 'space-mango', full_name: 'org/space-mango', html_url: 'https://github.com/org/space-mango', private: false, description: 'Core repo', updated_at: '2026-12-01T00:00:00Z' }]);
    }
    if (u.includes('api.github.com/user')) {
      return jsonResponse({ login: 'octocat' });
    }
    if (u.includes('api.dropboxapi.com')) {
      return jsonResponse({ entries: [{ '.tag': 'file', id: 'id:1', name: 'spec.pdf', path_display: '/spec.pdf' }], has_more: false });
    }
    if (u.includes('api.trello.com')) {
      return jsonResponse([{ id: 'brd_1', name: 'Launch Board', url: 'https://trello.com/b/1', closed: false }]);
    }
    if (u.includes('googleapis.com/drive')) {
      return jsonResponse({ files: [{ id: 'drv_1', name: 'Deck.pdf', mimeType: 'application/pdf', modifiedTime: '2026-12-01T00:00:00Z', webViewLink: 'https://drive.google.com/1' }] });
    }
    if (u.includes('graph.microsoft.com')) {
      return jsonResponse({ value: [{ id: 'ms_1', subject: 'Board Review', start: { dateTime: '2026-12-04T10:00:00Z' }, end: { dateTime: '2026-12-04T11:00:00Z' }, webLink: 'https://outlook.office.com/1' }] });
    }
    if (u.includes('api.airtable.com')) {
      return jsonResponse({ bases: [{ id: 'app_1', name: 'CRM Base', permissionLevel: 'read' }] });
    }
    if (u.includes('api.hubapi.com')) {
      return jsonResponse({ results: [{ id: 'hs_1', createdAt: '2026-12-01', properties: { email: 'ada@mango.test', firstname: 'Ada', lastname: 'Lovelace' } }] });
    }
    if (u.includes('api.zoom.us')) {
      return jsonResponse({ meetings: [{ id: 999, topic: 'Demo Day', start_time: '2026-12-05T15:00:00Z', duration: 30, status: 'waiting' }] });
    }
    if (u.includes('api.atlassian.com')) {
      return jsonResponse({ total: 1, issues: [{ id: 'jira_1', key: 'SM-42', fields: { summary: 'Ship FB-04', status: { name: 'In Progress' }, issuetype: { name: 'Task' }, assignee: { displayName: 'John' }, updated: '2026-12-01' } }] });
    }
    return new Response(JSON.stringify({ error: 'unexpected url' }), { status: 404 });
  };

  const factoryMap = {
    google: () => new GoogleWorkspaceConnector({ env, fetchImpl: mockFetch }),
    slack: () => new SlackConnector({ env, fetchImpl: mockFetch }),
    notion: () => new NotionConnector({ env, fetchImpl: mockFetch }),
    linear: () => new LinearConnector({ env, fetchImpl: mockFetch }),
    github: () => new DevelopmentProductivityConnector('github', { env, fetchImpl: mockFetch }),
    dropbox: () => new DevelopmentProductivityConnector('dropbox', { env, fetchImpl: mockFetch }),
    trello: () => new DevelopmentProductivityConnector('trello', { env, fetchImpl: mockFetch }),
    'google-drive': () => new GoogleDriveConnector({ env, fetchImpl: mockFetch }),
    'microsoft-365': () => new Microsoft365Connector({ env, fetchImpl: mockFetch }),
    airtable: () => new AirtableConnector({ env, fetchImpl: mockFetch }),
    hubspot: () => new HubSpotConnector({ env, fetchImpl: mockFetch }),
    zoom: () => new ZoomConnector({ env, fetchImpl: mockFetch }),
    jira: () => new JiraConnector({ env, fetchImpl: mockFetch }),
  };

  const pool = createActorScopedConnectorPool({
    adapterIds: Object.keys(factoryMap),
    adapterFactory: (id) => factoryMap[id](),
  });

  const ownerPrincipal = { issuer: 'https://auth.mango.test', subject: 'usr_owner' };
  const futureExp = Date.now() + 3_600_000;

  pool.adapter(ownerPrincipal, 'google').restoreTokens({
    accessToken: 'tok_g',
    refreshToken: 'ref_g',
    expiresAt: futureExp,
    scopes: ['https://www.googleapis.com/auth/calendar.events', 'https://www.googleapis.com/auth/tasks'],
  });
  pool.adapter(ownerPrincipal, 'slack').restoreTokens({ accessToken: 'tok_s', refreshToken: 'ref_s', expiresAt: futureExp, scopes: ['channels:read'] });
  pool.adapter(ownerPrincipal, 'notion').restoreTokens({ accessToken: 'tok_n', refreshToken: null, expiresAt: futureExp, scopes: [] });
  pool.adapter(ownerPrincipal, 'linear').restoreTokens({ accessToken: 'tok_l', refreshToken: 'ref_l', expiresAt: futureExp, scopes: ['read'] });
  pool.adapter(ownerPrincipal, 'github').restoreTokens({ accessToken: 'tok_gh', refreshToken: null, expiresAt: futureExp, scopes: ['public:repositories'] });
  pool.adapter(ownerPrincipal, 'dropbox').restoreTokens({ accessToken: 'tok_db', refreshToken: 'ref_db', expiresAt: futureExp, scopes: ['files.metadata.read'] });
  pool.adapter(ownerPrincipal, 'trello').restoreTokens({ accessToken: 'tok_tr', refreshToken: 'ref_tr', expiresAt: futureExp, scopes: ['read:board:trello'] });
  pool.adapter(ownerPrincipal, 'google-drive').restoreTokens({ accessToken: 'tok_gd', refreshToken: 'ref_gd', expiresAt: futureExp, scopes: ['https://www.googleapis.com/auth/drive.metadata.readonly'] });
  pool.adapter(ownerPrincipal, 'microsoft-365').restoreTokens({ accessToken: 'tok_ms', refreshToken: 'ref_ms', expiresAt: futureExp, scopes: ['User.Read', 'Calendars.Read'] });
  pool.adapter(ownerPrincipal, 'airtable').restoreTokens({ accessToken: 'tok_at', refreshToken: 'ref_at', expiresAt: futureExp, scopes: ['schema.bases:read'] });
  pool.adapter(ownerPrincipal, 'hubspot').restoreTokens({ accessToken: 'tok_hs', refreshToken: 'ref_hs', expiresAt: futureExp, scopes: ['crm.objects.contacts.read'] });
  pool.adapter(ownerPrincipal, 'zoom').restoreTokens({ accessToken: 'tok_zm', refreshToken: 'ref_zm', expiresAt: futureExp, scopes: ['meeting:read'] });
  pool.adapter(ownerPrincipal, 'jira').restoreTokens({
    accessToken: 'tok_jr',
    refreshToken: 'ref_jr',
    expiresAt: futureExp,
    scopes: ['read:jira-work', 'offline_access'],
    resources: [{ id: 'site_1', name: 'Mango Jira' }],
  });

  return { pool, ownerPrincipal };
}

test('FB-04.1: unifies all 13 OAuth adapters, fieldMap, $0-LLM query sync + SSE delta, and Petri 3s SLA / 403 BlockErrorPatch', async (t) => {
  const { pool, ownerPrincipal } = buildConnectorTestPool();

  // Verify all 13 adapters dispatch cleanly through execQueryConnector
  const cases = [
    { connectorId: 'google', operation: 'google_calendar.list', fieldMap: { summary: 'fld_title' }, expectedTitle: 'Mango Sync' },
    { connectorId: 'google', operation: 'google_tasks.list', fieldMap: { title: 'fld_title' }, expectedTitle: 'Buy Mangoes' },
    { connectorId: 'slack', operation: 'read', fieldMap: { name: 'fld_title' }, expectedTitle: 'general' },
    { connectorId: 'notion', operation: 'search', fieldMap: { title: 'fld_title' }, expectedTitle: 'Roadmap' },
    { connectorId: 'linear', operation: 'list', fieldMap: { title: 'fld_title' }, expectedTitle: 'Fix sync' },
    { connectorId: 'github', operation: 'read', fieldMap: { name: 'fld_title' }, expectedTitle: 'space-mango' },
    { connectorId: 'dropbox', operation: 'list', fieldMap: { name: 'fld_title' }, expectedTitle: 'spec.pdf' },
    { connectorId: 'trello', operation: 'list', fieldMap: { name: 'fld_title' }, expectedTitle: 'Launch Board' },
    { connectorId: 'google-drive', operation: 'list', fieldMap: { name: 'fld_title' }, expectedTitle: 'Deck.pdf' },
    { connectorId: 'microsoft-365', operation: 'list', fieldMap: { subject: 'fld_title' }, expectedTitle: 'Board Review' },
    { connectorId: 'airtable', operation: 'list', fieldMap: { name: 'fld_title' }, expectedTitle: 'CRM Base' },
    { connectorId: 'hubspot', operation: 'list', fieldMap: { email: 'fld_title' }, expectedTitle: 'ada@mango.test' },
    { connectorId: 'zoom', operation: 'list', fieldMap: { topic: 'fld_title' }, expectedTitle: 'Demo Day' },
    { connectorId: 'jira', operation: 'jira.issues.search', fieldMap: { summary: 'fld_title' }, expectedTitle: 'Ship FB-04' },
  ];

  for (const c of cases) {
    const res = await execQueryConnector({
      actor: { id: 'usr_owner' },
      principal: ownerPrincipal,
      connectorPool: pool,
      args: {
        connectorId: c.connectorId,
        operation: c.operation,
        fieldMap: c.fieldMap,
      },
    });
    assert.equal(res.ok, true, `${c.connectorId} (${c.operation}) should succeed: ${JSON.stringify(res)}`);
    assert.equal(res.connected, true, `${c.connectorId} (${c.operation}) should be connected: ${JSON.stringify(res)}`);
    assert.equal(res.items.length, 1);
    assert.equal(res.items[0].fld_title, c.expectedTitle);
  }

  // Test HTTP $0-LLM deterministic sync endpoint + SSE STATE_DELTA + Petri ReadOnlyConnectorRunner
  const h = createInProcessHarness({
    connectorPool: pool,
    resolvePrincipal: (_req, actor) =>
      actor?.id === 'usr_owner' ? ownerPrincipal : { issuer: 'https://auth.mango.test', subject: actor?.id || 'anon' },
  });

  const createRes = await h.requestJson('POST', '/api/v3/spaces', {
    actor: 'usr_owner',
    body: {
      format: 'space-mango-document',
      version: '4.0',
      name: 'Connector Sync Space',
      entities: {
        ent_events: {
          slug: 'events',
          label: 'Events',
          fields: {
            fld_external_id: { slug: 'external_id', type: 'string', label: 'External ID' },
            fld_title: { slug: 'title', type: 'string', label: 'Title', required: true },
          },
        },
      },
      queries: {
        qry_calendar: {
          entityId: 'ent_events',
          targetEntityId: 'ent_events',
          aggregate: 'list',
          connectorSource: {
            connectorId: 'google',
            operation: 'google_calendar.list',
            fieldMap: { id: 'fld_external_id', summary: 'fld_title' },
          },
        },
        qry_slack_readonly: {
          entityId: 'ent_events',
          aggregate: 'list',
          connectorSource: {
            connectorId: 'slack',
            operation: 'slack.conversations.list',
            fieldMap: { name: 'fld_title' },
          },
        },
      },
      cards: [
        {
          id: 'crd_events',
          title: 'Events',
          schemaVersion: 1,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
          defaultViewId: 'vw_main',
          views: [
            {
              id: 'vw_main',
              label: 'Main',
              entityId: 'ent_events',
              blocks: [{ id: 'blk_tbl', schemaVersion: 1, type: 'table', props: { entityId: 'ent_events', queryId: 'qry_calendar' } }],
            },
          ],
        },
      ],
    },
  });
  assert.equal(createRes.status, 201);
  const spaceId = createRes.json.space.spaceId;

  // Add a viewer to verify 403 permission gate
  await h.requestJson('POST', `/api/v3/spaces/${spaceId}/members`, {
    actor: 'usr_owner',
    body: { userId: 'usr_viewer', name: 'Viewer', role: 'viewer' },
  });
  const viewerSync = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/queries/qry_calendar/sync`, {
    actor: 'usr_viewer',
    body: {},
  });
  assert.equal(viewerSync.status, 403);

  // Open SSE stream before syncing so we observe STATE_DELTA live
  const sse = await h.openSse(`/api/v3/spaces/${spaceId}/stream`, { actor: 'usr_owner' });
  t.after(() => sse.close());
  await sse.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');

  // Sync qry_calendar (upserts into targetEntityId ent_events with $0 LLM tokens)
  const syncCal = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/queries/qry_calendar/sync`, {
    actor: 'usr_owner',
    body: {},
  });
  assert.equal(syncCal.status, 200);
  assert.equal(syncCal.json.ok, true);
  assert.equal(syncCal.json.llmTokens, 0);
  assert.equal(syncCal.json.upsertedCount, 1);
  assert.equal(syncCal.json.rows[0].fld_title, 'Mango Sync');

  const deltaFrame = await sse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data?.payloadJson?.deltaType === 'query_sync'
  );
  assert.equal(deltaFrame.data.payloadJson.queryId, 'qry_calendar');
  assert.equal(deltaFrame.data.payloadJson.llmTokens, 0);

  // Sync qry_slack_readonly (no targetEntityId -> returns mapped rows directly without upserting)
  const syncSlack = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/queries/qry_slack_readonly/sync`, {
    actor: 'usr_owner',
    body: {},
  });
  assert.equal(syncSlack.status, 200);
  assert.equal(syncSlack.json.rows[0].fld_title, 'general');
  assert.equal(syncSlack.json.upsertedCount, undefined);

  // Verify upserted row persisted in ent_events
  const recordsRes = await h.requestJson('GET', `/api/v3/spaces/${spaceId}/entities/ent_events/records`, {
    actor: 'usr_owner',
  });
  assert.equal(recordsRes.status, 200);
  assert.equal(recordsRes.json.records.length, 1);
  assert.equal(recordsRes.json.records[0].values.fld_title, 'Mango Sync');

  // Petri Net SPACE_BUILD Branch B (data_hydrate) wired to real connectorPool + 403 & 3s SLA
  const petriSuccess = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/command`, {
    actor: 'usr_owner',
    headers: { 'x-petri-drain-mode': 'sync' },
    body: {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_petri_ok',
      utterance: 'Build Notion summary table',
      targetBlocks: [
        {
          blockId: 'blk_notion_live',
          type: 'table',
          skeletonProps: {
            connectorId: 'notion',
            params: { operation: 'notion.search', fieldMap: { title: 'fld_title' } },
          },
        },
      ],
    },
  });
  assert.equal(petriSuccess.status, 200);
  const hydratedFrame = await sse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data?.targetBlockId === 'blk_notion_live'
  );
  assert.equal(hydratedFrame.data.payloadJson.block.propsJson.items[0].fld_title, 'Roadmap');

  // Petri 403 -> CONNECTOR_FORBIDDEN BlockErrorPatch + 3s SLA -> TRANSITION_TIMEOUT BlockErrorPatch
  const customPool = createActorScopedConnectorPool({
    adapterIds: ['slack', 'jira'],
    adapterFactory: (id) => ({
      status: () => ({ configured: true, connected: true, capabilities: [id === 'slack' ? 'slack.conversations.list' : 'jira.issues.search'] }),
      async execute() {
        if (id === 'slack') {
          throw Object.assign(new Error('403 Forbidden by Slack workspace policy'), { status: 403 });
        }
        await delay(3250);
        return { issues: [] };
      },
    }),
  });
  const hErr = createInProcessHarness({
    connectorPool: customPool,
    resolvePrincipal: () => ownerPrincipal,
  });
  const errSpace = await hErr.requestJson('POST', '/api/v3/spaces', {
    actor: 'usr_owner',
    body: {
      format: 'space-mango-document',
      version: '4.0',
      name: 'Petri Error Space',
      entities: {},
      queries: {},
      cards: [{ id: 'crd_1', title: 'Main', permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' }, defaultViewId: 'v1', views: [{ id: 'v1', label: 'V1', blocks: [] }] }],
    },
  });
  const errSpaceId = errSpace.json.space.spaceId;
  const errSse = await hErr.openSse(`/api/v3/spaces/${errSpaceId}/stream`, { actor: 'usr_owner' });
  t.after(() => errSse.close());
  await errSse.waitForFrame((f) => f.event === 'STATE_SNAPSHOT');

  const petriErrRes = await hErr.requestJson('POST', `/api/v3/spaces/${errSpaceId}/command`, {
    actor: 'usr_owner',
    headers: { 'x-petri-drain-mode': 'sync' },
    body: {
      commandType: 'dispatch_utterance',
      clientRequestKey: 'req_petri_err',
      utterance: 'Build Slack and Jira blocks',
      targetBlocks: [
        { blockId: 'blk_slack_403', type: 'table', skeletonProps: { connectorId: 'slack', params: { operation: 'slack.conversations.list' } } },
        { blockId: 'blk_jira_timeout', type: 'table', skeletonProps: { connectorId: 'jira', params: { operation: 'jira.issues.search' } } },
      ],
    },
  });
  assert.equal(petriErrRes.status, 200);

  const err403Frame = await errSse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data?.payloadJson?.deltaType === 'block_error' && f.data?.targetBlockId === 'blk_slack_403'
  );
  assert.equal(err403Frame.data.payloadJson.error.errorCode, 'CONNECTOR_FORBIDDEN');
  assert.equal(err403Frame.data.payloadJson.error.retryable, false);

  const errTimeoutFrame = await errSse.waitForFrame(
    (f) => f.event === 'STATE_DELTA' && f.data?.payloadJson?.deltaType === 'block_error' && f.data?.targetBlockId === 'blk_jira_timeout'
  );
  assert.equal(errTimeoutFrame.data.payloadJson.error.errorCode, 'TRANSITION_TIMEOUT');
  assert.equal(errTimeoutFrame.data.payloadJson.error.retryable, true);
});

test('FB-04.2: full v4.0 remix preserves docs/actions/aiTasks/companion/version, respects includeStarterRecords, and renders non-blank /s/:token previews', async () => {
  const h = createInProcessHarness();

  const createRes = await h.requestJson('POST', '/api/v3/spaces', {
    actor: 'usr_owner',
    body: {
      format: 'space-mango-document',
      version: '4.0',
      name: 'Goa Retreat Planner',
      subtitle: 'Sancoale, Goa',
      headline: 'Feel rejuvenated',
      icon: 'beach',
      theme: 'mango',
      ownerId: 'usr_owner_secret_leak_check',
      outcomes: ['Keep packing simple', 'Track shared costs'],
      companion: { enabled: true, persona: 'Mango Guide', cheersCount: 99 },
      entities: {
        ent_packing: {
          slug: 'packing',
          label: 'Packing List',
          fields: {
            fld_item: { slug: 'item', type: 'string', label: 'Item', required: true },
            fld_packed: { slug: 'packed', type: 'boolean', label: 'Packed' },
          },
        },
        ent_budget_private: {
          slug: 'private_budget',
          label: 'Private Budget',
          fields: { fld_note: { slug: 'note', type: 'string', label: 'Note', required: true } },
        },
        ent_guest_blocked: {
          slug: 'guest_blocked',
          label: 'Staff Only',
          fields: { fld_staff: { slug: 'staff', type: 'string', label: 'Staff', required: true } },
        },
      },
      docs: {
        doc_guide: { title: 'Trip Guide', initialMarkdown: '# Initial Guide' },
        doc_secret: { title: 'Secret Notes', initialMarkdown: '# Top Secret' },
      },
      queries: {
        qry_packing_count: {
          entityId: 'ent_packing',
          aggregate: 'count',
          connectorSource: { connectorId: 'notion', operation: 'notion.search', params: { databaseId: 'db_1', apiKey: 'secret_api_key' } },
        },
        qry_private_count: { entityId: 'ent_budget_private', aggregate: 'count' },
      },
      actions: {
        act_add_packing: { kind: 'record.create', entityId: 'ent_packing', label: 'Add item' },
        act_secret: { kind: 'record.create', entityId: 'ent_budget_private', label: 'Secret action' },
      },
      approvalRules: [
        { id: 'rule_pub', entityId: 'ent_packing', trigger: ['create'], predicate: { op: 'eq', fieldId: 'fld_item', value: 'Passport' }, approverRole: 'owner' },
        { id: 'rule_priv', entityId: 'ent_budget_private', trigger: ['create'], predicate: { op: 'eq', fieldId: 'fld_note', value: 'x' }, approverRole: 'owner' },
      ],
      aiTasks: {
        ai_suggest_pack: { label: 'Suggest items', instructions: 'Suggest items', targetEntityId: 'ent_packing' },
        ai_secret: { label: 'Secret AI', instructions: 'Private', targetEntityId: 'ent_budget_private' },
      },
      cards: [
        {
          id: 'crd_packing',
          title: 'Packing & Guide',
          schemaVersion: 1,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
          defaultViewId: 'vw_pack',
          views: [
            {
              id: 'vw_pack',
              label: 'Packing',
              docId: 'doc_guide',
              blocks: [
                { id: 'blk_1', schemaVersion: 1, type: 'table', props: { entityId: 'ent_packing', queryId: 'qry_packing_count' } },
                { id: 'blk_2', schemaVersion: 1, type: 'living-doc', props: { docId: 'doc_guide' } },
                { id: 'blk_3', schemaVersion: 1, type: 'button-row', props: { buttons: [{ label: 'Add', actionId: 'act_add_packing' }] } },
              ],
            },
          ],
        },
        {
          id: 'crd_private',
          title: 'Owner Vault',
          schemaVersion: 1,
          permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
          defaultViewId: 'vw_priv',
          views: [
            {
              id: 'vw_priv',
              label: 'Vault',
              docId: 'doc_secret',
              blocks: [{ id: 'blk_p1', schemaVersion: 1, type: 'table', props: { entityId: 'ent_budget_private', queryId: 'qry_private_count' } }],
            },
          ],
        },
        {
          id: 'crd_no_guest',
          title: 'No Guest Card',
          schemaVersion: 1,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view', guest: 'none' },
          defaultViewId: 'vw_ng',
          views: [
            {
              id: 'vw_ng',
              label: 'Staff',
              blocks: [{ id: 'blk_ng', schemaVersion: 1, type: 'table', props: { entityId: 'ent_guest_blocked' } }],
            },
          ],
        },
      ],
    },
  });
  assert.equal(createRes.status, 201);
  const spaceId = createRes.json.space.spaceId;

  // Edit Living Doc content in space_docs
  const docSave = await h.requestJson('PATCH', `/api/v3/spaces/${spaceId}/docs/doc_guide`, {
    actor: 'usr_owner',
    body: {
      title: 'Updated Goa Guide',
      markdownCache: '# Updated Goa Guide\nBring reef-safe sunscreen.',
      docJson: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Bring reef-safe sunscreen.' }] }],
      },
      expectedVersion: 1,
    },
  });
  assert.equal(docSave.status, 200);

  // Add starter & private records
  const rPub = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/entities/ent_packing/records`, {
    actor: 'usr_owner',
    body: { fld_item: 'Sunscreen', fld_packed: false },
  });
  assert.equal(rPub.status, 201);
  await h.requestJson('POST', `/api/v3/spaces/${spaceId}/entities/ent_budget_private/records`, {
    actor: 'usr_owner',
    body: { fld_note: 'Private flight cost $900' },
  });
  await h.requestJson('POST', `/api/v3/spaces/${spaceId}/entities/ent_guest_blocked/records`, {
    actor: 'usr_owner',
    body: { fld_staff: 'Internal staff shift' },
  });

  // Create default share link (includeSampleData: false)
  const shareRes = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/share-links`, {
    actor: 'usr_owner',
    body: { access: 'view', remixable: true },
  });
  assert.equal(shareRes.status, 201);
  const tokenDefault = shareRes.json.token;

  // Non-blank /s/:token preview returns role-filtered docsById & recordsByEntity, excluding private & guest='none' entities/docs
  const resolved = await h.requestJson('POST', `/api/v3/share/${tokenDefault}/resolve`, {
    actor: null,
    body: {},
  });
  assert.equal(resolved.status, 200);
  assert.deepEqual(resolved.json.cards.map((c) => c.id), ['crd_packing']);
  assert.ok(resolved.json.space.docsById.doc_guide);
  assert.equal(resolved.json.space.docsById.doc_guide.markdownCache, '# Updated Goa Guide\nBring reef-safe sunscreen.');
  assert.equal(resolved.json.space.docsById.doc_secret, undefined);
  assert.equal(resolved.json.space.recordsByEntity.ent_packing.length, 1);
  assert.equal(resolved.json.space.recordsByEntity.ent_packing[0].values.fld_item, 'Sunscreen');
  assert.equal(resolved.json.space.recordsByEntity.ent_budget_private, undefined);
  assert.equal(resolved.json.space.recordsByEntity.ent_guest_blocked, undefined);
  assert.equal(resolved.json.space.queries.qry_packing_count.value, 1);

  // Default remix (includeStarterRecords omitted -> false): preserves full v4.0 blueprint + space_docs, copies 0 records
  const remixDefault = await h.requestJson('POST', `/api/v3/share/${tokenDefault}/remix`, {
    actor: 'usr_maya',
    body: { name: 'Maya Goa Plan' },
  });
  assert.equal(remixDefault.status, 201);
  const remixedDoc = remixDefault.json.document;
  assert.equal(remixedDoc.version, '4.0');
  assert.equal(remixedDoc.subtitle, 'Sancoale, Goa');
  assert.equal(remixedDoc.headline, 'Feel rejuvenated');
  assert.deepEqual(remixedDoc.outcomes, ['Keep packing simple', 'Track shared costs']);
  assert.equal(remixedDoc.companion?.enabled, true);
  assert.equal('cheersCount' in (remixedDoc.companion || {}), false);
  assert.equal('ownerId' in remixedDoc, false);
  assert.equal('apiKey' in remixedDoc.queries.qry_packing_count.connectorSource.params, false);
  assert.equal(remixedDoc.queries.qry_packing_count.connectorSource.params.databaseId, 'db_1');
  assert.ok(remixedDoc.docs.doc_guide);
  assert.equal(remixedDoc.docs.doc_secret, undefined);
  assert.ok(remixedDoc.actions.act_add_packing);
  assert.equal(remixedDoc.actions.act_secret, undefined);
  assert.ok(remixedDoc.aiTasks.ai_suggest_pack);
  assert.equal(remixedDoc.aiTasks.ai_secret, undefined);
  assert.equal(remixedDoc.approvalRules.length, 1);
  assert.deepEqual(remixedDoc.cards.map((c) => c.id), ['crd_packing']);
  assert.equal(remixDefault.json.docsById.doc_guide.markdownCache, '# Updated Goa Guide\nBring reef-safe sunscreen.');
  assert.equal(remixDefault.json.recordsByEntity.ent_packing.length, 0);

  // Remix with includeStarterRecords: true -> clones starter rows for allowed public entities only
  const remixWithRows = await h.requestJson('POST', `/api/v3/share/${tokenDefault}/remix`, {
    actor: 'usr_maya',
    body: { name: 'Maya Goa Plan With Rows', includeStarterRecords: true },
  });
  assert.equal(remixWithRows.status, 201);
  assert.equal(remixWithRows.json.recordsByEntity.ent_packing.length, 1);
  assert.equal(remixWithRows.json.recordsByEntity.ent_packing[0].values.fld_item, 'Sunscreen');
  assert.notEqual(remixWithRows.json.recordsByEntity.ent_packing[0].id, rPub.json.record.id);
  assert.equal(remixWithRows.json.recordsByEntity.ent_budget_private, undefined);
  assert.equal(remixWithRows.json.recordsByEntity.ent_guest_blocked, undefined);

  // Share link created with includeSampleData: true also clones starter rows automatically
  const shareSampleRes = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/share-links`, {
    actor: 'usr_owner',
    body: { access: 'view', remixable: true, includeSampleData: true },
  });
  assert.equal(shareSampleRes.status, 201);
  const remixFromSampleLink = await h.requestJson('POST', `/api/v3/share/${shareSampleRes.json.token}/remix`, {
    actor: 'usr_liam',
    body: { name: 'Liam Goa Plan' },
  });
  assert.equal(remixFromSampleLink.status, 201);
  assert.equal(remixFromSampleLink.json.recordsByEntity.ent_packing.length, 1);
});

test('FB-04.3: creating a second share link does NOT silently revoke the first share link (memory & Postgres)', async () => {
  const h = createInProcessHarness();
  const created = await h.requestJson('POST', '/api/v3/spaces', {
    actor: 'usr_owner',
    body: {
      format: 'space-mango-document',
      version: '4.0',
      name: 'Multi-Tab Share Space',
      entities: {},
      queries: {},
      cards: [{ id: 'crd_1', title: 'Public', permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' }, defaultViewId: 'v1', views: [{ id: 'v1', label: 'V1', blocks: [] }] }],
    },
  });
  const spaceId = created.json.space.spaceId;

  const link1 = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/share-links`, {
    actor: 'usr_owner',
    body: { access: 'view', remixable: true },
  });
  const link2 = await h.requestJson('POST', `/api/v3/spaces/${spaceId}/share-links`, {
    actor: 'usr_owner',
    body: { access: 'view', remixable: true },
  });
  assert.equal(link1.status, 201);
  assert.equal(link2.status, 201);

  const res1 = await h.requestJson('POST', `/api/v3/share/${link1.json.token}/resolve`, { actor: null, body: {} });
  const res2 = await h.requestJson('POST', `/api/v3/share/${link2.json.token}/resolve`, { actor: null, body: {} });
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);

  // Verify Postgres space-sharing domain also preserves Link 1 when Link 2 is created (and clones v4.0 docs)
  const shareLinksDb = new Map();
  const docsDb = new Map([
    [
      'doc_pg_1',
      {
        id: 'doc_pg_1',
        space_id: 'spc_pg_1',
        card_id: null,
        title: 'PG Living Doc',
        doc_json: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Live PG prose' }] }] },
        markdown_cache: 'Live PG prose',
        record_version: 2,
      },
    ],
  ]);
  const spaceDoc = {
    format: 'space-mango-document',
    version: '4.0',
    name: 'PG Share Space',
    subtitle: 'PG Sub',
    entities: {},
    docs: { doc_pg_1: { title: 'PG Living Doc', initialMarkdown: 'Initial' } },
    queries: {},
    actions: { act_pg: { kind: 'ui.toast', label: 'Say hi' } },
    cards: [{ id: 'crd_pg', title: 'PG Card', permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' }, defaultViewId: 'v1', views: [{ id: 'v1', label: 'V1', docId: 'doc_pg_1', blocks: [] }] }],
  };
  let createdRemixPayload = null;
  const mockPool = {
    async query(sql, params = []) {
      if (sql.includes('FROM public.spaces s')) {
        return { rows: [{ id: 'spc_pg_1', tenant_id: 'tnt_1', name: spaceDoc.name, published_revision_id: 'rev_1', member_role: 'owner', updated_at: new Date() }] };
      }
      if (sql.startsWith('SELECT * FROM public.spaces WHERE id = $1')) {
        return { rows: [{ id: 'spc_pg_1', tenant_id: 'tnt_1', name: spaceDoc.name, published_revision_id: 'rev_1', updated_at: new Date() }] };
      }
      if (sql.startsWith('UPDATE public.share_links') && sql.includes('SET revoked_at = now()')) {
        throw new Error('createShareLink must NOT revoke existing links unless revokeExisting === true');
      }
      if (sql.startsWith('INSERT INTO public.share_links')) {
        const [id, sId, cardId, tokenHash, access, remixable, requiresAuth, expiresAt, createdBy] = params;
        shareLinksDb.set(id, { id, space_id: sId, card_id: cardId, token_hash: tokenHash, access, remixable, requires_auth: requiresAuth, expires_at: expiresAt, revoked_at: null, use_count: 0, created_by: createdBy, created_at: new Date() });
        return { rows: [] };
      }
      if (sql.startsWith('SELECT * FROM public.share_links WHERE token_hash = $1')) {
        return { rows: [...shareLinksDb.values()].filter((l) => l.token_hash === params[0]) };
      }
      if (sql.startsWith('UPDATE public.share_links SET use_count')) {
        return { rows: [] };
      }
      if (sql.startsWith('SELECT card_id, emoji FROM public.card_reactions')) {
        return { rows: [] };
      }
      if (sql.startsWith('SELECT * FROM public.space_records')) {
        return { rows: [] };
      }
      if (sql.startsWith('SELECT * FROM public.space_docs WHERE space_id = $1')) {
        return { rows: [...docsDb.values()].filter((d) => d.space_id === params[0]) };
      }
      if (sql.startsWith('UPDATE public.space_docs SET')) {
        const [id, sId, title, docJson, md] = params;
        docsDb.set(id, { id, space_id: sId, title, doc_json: JSON.parse(docJson), markdown_cache: md, record_version: 2 });
        return { rows: [docsDb.get(id)] };
      }
      return { rows: [] };
    },
  };

  const pgSharing = createPostgresSpaceSharingDomain({
    pool: mockPool,
    loadSpaceWithRole: async () => ({ id: 'spc_pg_1', tenant_id: 'tnt_1', name: spaceDoc.name, published_revision_id: 'rev_1', member_role: 'owner' }),
    loadRevisionDoc: async () => ({ id: 'rev_1', document_json: spaceDoc }),
    createSpace: async (_actor, doc) => {
      createdRemixPayload = doc;
      return { ...doc, spaceId: 'spc_pg_remix' };
    },
    getSpaceDetail: async () => ({}),
  });

  const pgLink1 = await pgSharing.createShareLink('usr_owner', 'spc_pg_1', { access: 'view', remixable: true });
  const pgLink2 = await pgSharing.createShareLink('usr_owner', 'spc_pg_1', { access: 'view', remixable: true });
  const pgResolved1 = await pgSharing.resolveShareToken(pgLink1.token);
  const pgResolved2 = await pgSharing.resolveShareToken(pgLink2.token);
  assert.equal(pgResolved1.linkId, pgLink1.link.id);
  assert.equal(pgResolved2.linkId, pgLink2.link.id);
  assert.equal(pgResolved1.space.docsById.doc_pg_1.markdownCache, 'Live PG prose');

  const pgRemixed = await pgSharing.remixFromShareToken('usr_maya', pgLink1.token, { name: 'PG Remix' });
  assert.equal(pgRemixed.version, '4.0');
  assert.equal(pgRemixed.subtitle, 'PG Sub');
  assert.ok(pgRemixed.actions.act_pg);
  const clonedPgDocId = Object.keys(createdRemixPayload.docs)[0];
  assert.notEqual(clonedPgDocId, 'doc_pg_1');
  assert.equal(docsDb.get(clonedPgDocId)?.markdown_cache, 'Live PG prose');
});
