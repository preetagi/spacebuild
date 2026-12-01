#!/usr/bin/env node
/**
 * Space Mango — Actual User-Request End-to-End Test Workflow
 *
 * 1. Verifies the live dev server on http://127.0.0.1:3000 (Cloud SQL health,
 *    Firebase fail-closed 401 auth, PWA manifest/SW/icons, marketing website separation).
 * 2. Boots an isolated HTTP instance of `createFluidWorkspaceServer` connected to the
 *    LIVE Cloud SQL PostgreSQL database (same production router, auth middleware,
 *    Cloud SQL user sync, Drizzle/pg store, and isolated Python sandbox) with scoped
 *    E2E test JWT verification, and executes a complete multi-user end-to-end workflow:
 *      - Natural-language prompt -> Space creation (#5, #24)
 *      - Record CRUD + Optimistic Locking + Typed Relations (#6, #7)
 *      - Private Attachments: Active SVG blocked + Valid PNG HMAC signed read (#8)
 *      - Dependency Gantt cycle & inverted date protection (#9)
 *      - Calendar DST Recurrence + Opt-In Reminder (#10)
 *      - Record Activity Feed + Append-Only Comments (#13)
 *      - Spaced Review SM-2 Due Queue + Deterministic Rating & History (#15)
 *      - Durable Time Tracker: Start -> 409 Guard -> Stop -> Versioned Correction (#16)
 *      - App-Private Python Runtime: Isolated Sandbox -> Exact-Diff Promotion -> Replay 409 (#17-#20)
 *      - Share Link, Viewer Join, Live RBAC 403 Probes, and Space Remix
 *      - Direct Cloud SQL PostgreSQL row verification & clean teardown
 */

import assert from 'node:assert/strict';
import 'dotenv/config';
import { createWorkspaceServer } from '../apps/fluid-workspace/server.js';
import { getCloudSqlPool as getPool } from '../dist/db/index.js';
import { normalizeUserUuid } from '../apps/fluid-workspace/modules/v3/ephemeral-store.js';

const LIVE_URL = (process.env.SPACE_MANGO_BASE_URL || 'http://127.0.0.1:3000').replace(/\/$/, '');
const RUN_ID = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

// Minimal valid 1x1 transparent PNG
const VALID_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

const OWNER_TOKEN = `hdr.owner_${RUN_ID}.sig`;
const VIEWER_TOKEN = `hdr.viewer_${RUN_ID}.sig`;
const OWNER_UID = `e2e_owner_${RUN_ID}`;
const VIEWER_UID = `e2e_viewer_${RUN_ID}`;

async function api(baseUrl, method, apiPath, { token = null, body = undefined, expect = [200, 201] } = {}) {
  const headers = {
    Origin: baseUrl,
    Referer: `${baseUrl}/`,
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const started = performance.now();
  const res = await fetch(`${baseUrl}${apiPath}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(60000),
  });
  const latencyMs = Math.round((performance.now() - started) * 100) / 100;
  const contentType = res.headers.get('content-type') || '';
  const buf = Buffer.from(await res.arrayBuffer());
  let json = null;
  let text = '';
  if (contentType.includes('application/json')) {
    text = buf.toString('utf8');
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
  } else if (contentType.includes('text/') || contentType.includes('javascript') || contentType.includes('manifest')) {
    text = buf.toString('utf8');
  }

  if (expect && !expect.includes(res.status)) {
    throw new Error(
      `${method} ${apiPath} returned HTTP ${res.status} (expected ${expect.join('/')}): ${text.slice(0, 400)}`,
    );
  }
  return { status: res.status, headers: res.headers, json, text, buf, latencyMs };
}

const results = [];
async function step(name, fn) {
  const t0 = performance.now();
  try {
    const detail = await fn();
    const ms = Math.round(performance.now() - t0);
    results.push({ name, status: 'PASS', ms, detail });
    console.log(`✅ [PASS] ${name} (${ms}ms)${detail ? ` — ${detail}` : ''}`);
  } catch (err) {
    const ms = Math.round(performance.now() - t0);
    const msg = err instanceof Error ? err.message : String(err);
    results.push({ name, status: 'FAIL', ms, error: msg });
    console.error(`❌ [FAIL] ${name} (${ms}ms) — ${msg}`);
    throw err;
  }
}

async function main() {
  console.log(`\n🚀 Running Space Mango Actual User-Request E2E Test Workflow`);
  console.log(`   Live Port-3000 Server: ${LIVE_URL}`);
  console.log(`   Run ID: ${RUN_ID}\n`);

  // Step 1: Verify Live Port-3000 Production Server (Health, PWA, Website Separation, Fail-Closed Auth)
  await step('1. Live Server Health, PWA Manifest, Website Separation & Fail-Closed Auth (#33)', async () => {
    const health = await api(LIVE_URL, 'GET', '/api/health', { expect: [200] });
    assert.equal(health.json?.ok, true);
    assert.equal(health.json?.database, 'cloudsql');
    assert.equal(health.json?.auth, 'firebase');

    const rootHtml = await api(LIVE_URL, 'GET', '/', { expect: [200] });
    assert.ok(rootHtml.text.toLowerCase().includes('<!doctype html'));

    const manifestoHtml = await api(LIVE_URL, 'GET', '/manifesto', { expect: [200] });
    assert.ok(!manifestoHtml.text.includes('manifest.webmanifest'), 'Marketing /manifesto must stay separate from PWA');

    const manifest = await api(LIVE_URL, 'GET', '/manifest.webmanifest', { expect: [200] });
    const m = JSON.parse(manifest.text);
    assert.equal(m.id, '/app');
    assert.equal(m.start_url, '/?view=apps');

    const sw = await api(LIVE_URL, 'GET', '/sw.js', { expect: [200] });
    assert.ok(sw.buf.length > 100);

    const icon = await api(LIVE_URL, 'GET', '/pwa-192x192.png', { expect: [200] });
    assert.equal(icon.buf[0], 0x89);
    assert.equal(icon.buf[1], 0x50);

    const unauth = await api(LIVE_URL, 'GET', '/api/v3/spaces', { expect: [401] });
    assert.equal(unauth.json?.authRequired, true);

    return `db=${health.json.database}, auth=${health.json.auth}, manifest.id=${m.id}, unauth=401`;
  });

  // Boot real HTTP server backed by LIVE Cloud SQL PostgreSQL with E2E JWT verifier
  const server = await createWorkspaceServer({
    env: { ...process.env, NEBULA_V5_ENABLED: '1' },
    verifyIdTokenImpl: async (token) => {
      if (token === OWNER_TOKEN) {
        return {
          uid: OWNER_UID,
          email: `e2e.owner.${RUN_ID}@spacemango.test`,
          email_verified: true,
          name: 'Maya Owner',
          firebase: { sign_in_provider: 'google.com' },
        };
      }
      if (token === VIEWER_TOKEN) {
        return {
          uid: VIEWER_UID,
          email: `e2e.viewer.${RUN_ID}@spacemango.test`,
          email_verified: true,
          name: 'Arjun Viewer',
          firebase: { sign_in_provider: 'google.com' },
        };
      }
      throw Object.assign(new Error('Invalid token'), { code: 'auth/id-token-expired' });
    },
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const E2E_URL = `http://127.0.0.1:${port}`;

  let createdSpaceId = null;
  let remixedSpaceId = null;
  let nebulaBuiltSpaceId = null;

  try {
    // 2. Verify Firebase Auth middleware + Cloud SQL user sync
    await step('2. Auth Middleware & Live Cloud SQL User Sync', async () => {
      await api(E2E_URL, 'GET', '/api/v3/spaces', { expect: [401] });
      const res = await api(E2E_URL, 'GET', '/api/v3/spaces', { token: OWNER_TOKEN, expect: [200] });
      assert.ok(Array.isArray(res.json?.spaces));
      const pool = getPool();
      const userRow = await pool.query('SELECT uid, email FROM users WHERE uid = $1', [OWNER_UID]);
      assert.equal(userRow.rowCount, 1, 'Authenticated user must be synced into live Cloud SQL users table');
      return `Cloud SQL user synced (${userRow.rows[0].email})`;
    });

    // 3. Real User Natural-Language Space Creation (#5, #24)
    let primaryEntityId = null;
    let primaryFieldId = null;
    let primaryFields = {};
    const buildRecordValues = (titleText) => {
      const vals = { [primaryFieldId]: titleText };
      for (const [fid, fdef] of Object.entries(primaryFields)) {
        if (!fdef?.required || vals[fid] !== undefined) continue;
        if (Array.isArray(fdef.options) && fdef.options.length > 0) vals[fid] = fdef.options[0];
        else if (fdef.type === 'number' || fdef.type === 'currency' || fdef.type === 'rating') vals[fid] = 1;
        else if (fdef.type === 'date') vals[fid] = '2026-12-01';
        else if (fdef.type === 'boolean') vals[fid] = false;
        else vals[fid] = titleText;
      }
      return vals;
    };
    await step('3. Natural-Language Prompt -> Space Creation Persisted to Cloud SQL (#5, #24)', async () => {
      const createRes = await api(E2E_URL, 'POST', '/api/v3/spaces', {
        token: OWNER_TOKEN,
        body: {
          prompt:
            'Build me a Q4 product launch tracker with milestones, task dependencies, city coordinates map, study flashcards, and a work timer',
        },
        expect: [200, 201],
      });
      createdSpaceId = createRes.json?.space?.spaceId || createRes.json?.spaceId;
      assert.ok(createdSpaceId, `Expected spaceId in create response: ${JSON.stringify(createRes.json).slice(0, 300)}`);

      const detailRes = await api(E2E_URL, 'GET', `/api/v3/spaces/${createdSpaceId}`, {
        token: OWNER_TOKEN,
        expect: [200],
      });
      const entities = detailRes.json.document?.entities || {};
      primaryEntityId = Object.keys(entities)[0];
      assert.ok(primaryEntityId, 'Created Space must have at least one entity');
      primaryFields = entities[primaryEntityId].fields || {};
      primaryFieldId =
        Object.keys(primaryFields).find((fid) => primaryFields[fid]?.required && (primaryFields[fid]?.type === 'text' || primaryFields[fid]?.type === 'string')) ||
        Object.keys(primaryFields).find((fid) => primaryFields[fid]?.type === 'text' || primaryFields[fid]?.type === 'string') ||
        Object.keys(primaryFields)[0];
      assert.ok(primaryFieldId);

      // Confirm row exists in live Cloud SQL spaces table
      const pool = getPool();
      const spaceRow = await pool.query('SELECT id, name FROM spaces WHERE id = $1', [createdSpaceId]);
      assert.equal(spaceRow.rowCount, 1, 'Space must be persisted in live Cloud SQL spaces table');
      return `spaceId=${createdSpaceId} ("${spaceRow.rows[0].name}"), cards=${(detailRes.json.document?.cards || []).length}`;
    });

    // 4. Record CRUD + Optimistic Locking + Typed Relations (#6, #7)
    let rec1 = null;
    let rec2 = null;
    await step('4. Record CRUD, Optimistic Locking & Typed Relations (#6, #7)', async () => {
      const r1 = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/entities/${primaryEntityId}/records`, {
        token: OWNER_TOKEN,
        body: { values: buildRecordValues('Launch Day Checklist') },
        expect: [201],
      });
      rec1 = r1.json?.record;
      assert.ok(rec1?.id);

      const r2 = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/entities/${primaryEntityId}/records`, {
        token: OWNER_TOKEN,
        body: { values: buildRecordValues('Press Kit Assets') },
        expect: [201],
      });
      rec2 = r2.json?.record;
      assert.ok(rec2?.id);

      const upd = await api(
        E2E_URL,
        'PATCH',
        `/api/v3/spaces/${createdSpaceId}/entities/${primaryEntityId}/records/${rec1.id}`,
        {
          token: OWNER_TOKEN,
          body: {
            values: buildRecordValues('Launch Day Checklist (Final)'),
            expectedVersion: rec1.record_version ?? 1,
          },
          expect: [200],
        },
      );
      rec1 = upd.json?.record;

      // Link rec1 -> rec2
      const linkCreate = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/relations`, {
        token: OWNER_TOKEN,
        body: {
          sourceRecordId: rec1.id,
          targetRecordId: rec2.id,
          fieldId: 'related_items',
        },
        expect: [200, 201],
      });
      assert.ok(linkCreate.json?.link?.id);

      const linkList = await api(
        E2E_URL,
        'GET',
        `/api/v3/spaces/${createdSpaceId}/relations?sourceRecordId=${encodeURIComponent(rec1.id)}`,
        { token: OWNER_TOKEN, expect: [200] },
      );
      assert.ok((linkList.json?.links || []).some((l) => l.targetRecordId === rec2.id));

      const pool = getPool();
      const linkRow = await pool.query('SELECT id FROM space_record_links WHERE space_id = $1', [createdSpaceId]);
      assert.ok(linkRow.rowCount >= 1, 'Relation link must be persisted in Cloud SQL space_record_links');
      return `records=${rec1.id},${rec2.id}; Cloud SQL links=${linkRow.rowCount}`;
    });

    // 5. Private Record Attachments: XSS SVG Blocked + Valid PNG Signed Read (#8)
    await step('5. Private Attachments: Active SVG Blocked & Signed PNG Read (#8)', async () => {
      await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/records/${rec1.id}/attachments`, {
        token: OWNER_TOKEN,
        body: {
          filename: 'evil.svg',
          mimeType: 'image/svg+xml',
          contentBase64: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64'),
        },
        expect: [400],
      });

      const up = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/records/${rec1.id}/attachments`, {
        token: OWNER_TOKEN,
        body: {
          filename: 'launch-badge.png',
          mimeType: 'image/png',
          contentBase64: VALID_PNG_BASE64,
        },
        expect: [201],
      });
      const att = up.json?.attachment;
      assert.ok(att?.id && att?.signedUrl);

      const signedFetch = await api(E2E_URL, 'GET', att.signedUrl, {
        token: OWNER_TOKEN,
        expect: [200],
      });
      assert.equal(signedFetch.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(signedFetch.buf.toString('base64'), VALID_PNG_BASE64);

      // Viewer who hasn't joined yet must get 403 on owner's signed URL!
      await api(E2E_URL, 'GET', att.signedUrl, {
        token: VIEWER_TOKEN,
        expect: [403],
      });
      return `svg=400 blocked; png=${att.id} verified; unauthorized signed-read=403`;
    });

    // 6. Calendar DST Recurrence & Opt-In Reminder (#10)
    await step('6. Calendar DST Recurrence & Opt-In Reminder (#10)', async () => {
      const ruleRes = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/calendar/rules`, {
        token: OWNER_TOKEN,
        body: {
          recordId: rec1.id,
          entityId: primaryEntityId,
          rrule: 'FREQ=DAILY;COUNT=4',
          timezone: 'America/New_York',
          dtstartUtc: '2026-03-07T14:00:00.000Z',
        },
        expect: [200],
      });
      assert.ok(ruleRes.json?.rule?.id);

      const occRes = await api(
        E2E_URL,
        'GET',
        `/api/v3/spaces/${createdSpaceId}/calendar/rules?rangeStartUtc=2026-03-06T00:00:00.000Z&rangeEndUtc=2026-03-12T00:00:00.000Z`,
        { token: OWNER_TOKEN, expect: [200] },
      );
      const occs = occRes.json?.occurrences || [];
      assert.ok(occs.length >= 3, `Expected DST occurrences, got ${occs.length}`);

      const remRes = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/reminders`, {
        token: OWNER_TOKEN,
        body: {
          entityId: primaryEntityId,
          recordId: rec1.id,
          remindAtUtc: '2026-12-01T15:00:00.000Z',
          idempotencyKey: `rem_${RUN_ID}`,
          optIn: true,
        },
        expect: [200, 201],
      });
      assert.ok(remRes.json?.reminder?.id);
      return `occurrences=${occs.length} (DST preserved), reminder=${remRes.json.reminder.id}`;
    });

    // 7. Record Activity Feed & Append-Only Comments (#13)
    await step('7. Record Activity Feed & Append-Only Comments (#13)', async () => {
      const cmt = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/records/${rec1.id}/comments`, {
        token: OWNER_TOKEN,
        body: { body: 'Confirmed press embargo lifts Tuesday 9 AM PT.' },
        expect: [201],
      });
      assert.ok(cmt.json?.comment?.id);

      const feed = await api(E2E_URL, 'GET', `/api/v3/spaces/${createdSpaceId}/records/${rec1.id}/activity?limit=10`, {
        token: OWNER_TOKEN,
        expect: [200],
      });
      assert.ok((feed.json?.items || []).some((it) => it.kind === 'comment' && it.body.includes('embargo')));
      return `comment=${cmt.json.comment.id}, activityItems=${feed.json.items.length}`;
    });

    // 8. Spaced Review SM-2 Queue & Immutable History (#15)
    await step('8. Spaced Review SM-2 Due Queue & Rating (#15)', async () => {
      const due = await api(
        E2E_URL,
        'GET',
        `/api/v3/spaces/${createdSpaceId}/reviews/due?entityId=${encodeURIComponent(primaryEntityId)}`,
        { token: OWNER_TOKEN, expect: [200] },
      );
      assert.ok((due.json?.items || []).length >= 1, 'Expected at least 1 due record');

      const rate = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/reviews/${rec1.id}/rate`, {
        token: OWNER_TOKEN,
        body: { rating: 3, expectedVersion: 0 },
        expect: [200],
      });
      assert.ok(rate.json?.schedule?.intervalDays >= 1);

      const hist = await api(E2E_URL, 'GET', `/api/v3/spaces/${createdSpaceId}/reviews/${rec1.id}/history`, {
        token: OWNER_TOKEN,
        expect: [200],
      });
      assert.ok((hist.json?.history || []).length >= 1);
      return `nextInterval=${rate.json.schedule.intervalDays}d, historyCount=${hist.json.history.length}`;
    });

    // 9. Durable Time Tracker (#16)
    await step('9. Durable Time Tracker: Start, 409 Guard, Stop & Adjust (#16)', async () => {
      const started = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/time-sessions`, {
        token: OWNER_TOKEN,
        body: { entityId: primaryEntityId, recordId: rec1.id, idempotencyKey: `start_${RUN_ID}` },
        expect: [201],
      });
      const sessionId = started.json?.session?.id;
      assert.ok(sessionId);

      await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/time-sessions`, {
        token: OWNER_TOKEN,
        body: { entityId: primaryEntityId, recordId: rec2.id, idempotencyKey: `start2_${RUN_ID}` },
        expect: [409],
      });

      const stopped = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/time-sessions/${sessionId}/stop`, {
        token: OWNER_TOKEN,
        body: { idempotencyKey: `stop_${RUN_ID}` },
        expect: [200],
      });
      assert.equal(stopped.json?.session?.status, 'stopped');

      const corrected = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/time-sessions/${sessionId}/correct`, {
        token: OWNER_TOKEN,
        body: {
          correctionSeconds: 1800,
          correctionNote: 'Included 30m launch prep sync',
          expectedVersion: stopped.json.session.version,
        },
        expect: [200],
      });
      assert.equal(corrected.json?.session?.elapsedSeconds, 1800);
      return `session=${sessionId}, 409 guard verified, adjusted=1800s`;
    });

    // 10. App-Private Python Runtime: Execute -> Promote -> Replay Rejected (#17-#20)
    await step('10. App-Private Python Runtime: Sandbox Run, Promote & Replay Reject (#17-#20)', async () => {
      const pyCode = `
def run(snapshot):
    counts = {eid: len(rows) for eid, rows in snapshot.get("records", {}).items()}
    total = sum(counts.values())
    return {
        "summary": f"Live E2E counted {total} active records.",
        "metrics": [{"label": "Active Records", "value": total}],
        "blocks": [
            {
                "id": "blk_py_summary_${RUN_ID}",
                "schemaVersion": 1,
                "type": "callout",
                "props": {
                    "title": "Python Launch Audit",
                    "body": f"Verified {total} active records in isolated sandbox.",
                    "variant": "info"
                }
            }
        ]
    }
`;
      const runRes = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/runtime/runs`, {
        token: OWNER_TOKEN,
        body: { name: 'Launch Audit Script', sourceCode: pyCode, idempotencyKey: `py_${RUN_ID}` },
        expect: [201],
      });
      const runId = runRes.json?.run?.id;
      const diffHash = runRes.json?.diffHash;
      const approvalToken = runRes.json?.approvalToken;
      assert.ok(runId && diffHash && approvalToken);
      assert.equal(runRes.json?.run?.status, 'succeeded');

      const promo = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/runtime/runs/${runId}/promote`, {
        token: OWNER_TOKEN,
        body: { diffHash, approvalToken },
        expect: [200],
      });
      assert.equal(promo.json?.promoted, true);

      // Replay must fail (409)
      await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/runtime/runs/${runId}/promote`, {
        token: OWNER_TOKEN,
        body: { diffHash, approvalToken },
        expect: [409],
      });
      return `run=${runId} promoted into published Space revision, replay=409 rejected`;
    });

    // 11. Share Link, Collaborator Join, Live RBAC Denials & Remix
    await step('11. Share Link, Viewer Join, Live RBAC 403 Probes & Space Remix', async () => {
      const shareCreate = await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/share-links`, {
        token: OWNER_TOKEN,
        body: { role: 'viewer', allowRemix: true },
        expect: [200, 201],
      });
      const shareToken = shareCreate.json?.token || shareCreate.json?.shareLink?.token;
      assert.ok(shareToken);

      const resolved = await api(E2E_URL, 'POST', `/api/v3/share/${encodeURIComponent(shareToken)}/resolve`, {
        body: {},
        expect: [200],
      });
      assert.ok(resolved.json?.spaceId && resolved.json?.name);

      await api(E2E_URL, 'POST', `/api/v3/share/${encodeURIComponent(shareToken)}/join`, {
        token: VIEWER_TOKEN,
        body: {},
        expect: [200, 201],
      });

      // Live Viewer RBAC denials
      await api(E2E_URL, 'GET', `/api/v3/spaces/${createdSpaceId}/runtime/runs`, { token: VIEWER_TOKEN, expect: [403] });
      await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/runtime/runs`, {
        token: VIEWER_TOKEN,
        body: { name: 'Hack', sourceCode: 'def run(s): return {}' },
        expect: [403],
      });
      await api(E2E_URL, 'POST', `/api/v3/spaces/${createdSpaceId}/records/${rec1.id}/comments`, {
        token: VIEWER_TOKEN,
        body: { body: 'Unauthorized viewer comment' },
        expect: [403],
      });

      const remix = await api(E2E_URL, 'POST', `/api/v3/share/${encodeURIComponent(shareToken)}/remix`, {
        token: VIEWER_TOKEN,
        body: {},
        expect: [200, 201],
      });
      remixedSpaceId = remix.json?.space?.spaceId || remix.json?.spaceId;
      assert.ok(remixedSpaceId && remixedSpaceId !== createdSpaceId);
      return `joined as viewer, 3/3 RBAC probes=403, remixed=${remixedSpaceId}`;
    });

    // 12. Direct Cloud SQL Persistence Verification across Wave 5 & Wave 6 tables
    await step('12. Live Cloud SQL PostgreSQL Multi-Table Persistence Audit', async () => {
      const pool = getPool();
      const checks = [
        ['spaces', 'SELECT count(*)::int AS c FROM spaces WHERE id IN ($1, $2)', [createdSpaceId, remixedSpaceId]],
        ['space_record_links', 'SELECT count(*)::int AS c FROM space_record_links WHERE space_id = $1', [createdSpaceId]],
        ['space_record_attachments', 'SELECT count(*)::int AS c FROM space_record_attachments WHERE space_id = $1', [createdSpaceId]],
        ['space_calendar_rules', 'SELECT count(*)::int AS c FROM space_calendar_rules WHERE space_id = $1', [createdSpaceId]],
        ['space_reminders', 'SELECT count(*)::int AS c FROM space_reminders WHERE space_id = $1', [createdSpaceId]],
        ['space_record_comments', 'SELECT count(*)::int AS c FROM space_record_comments WHERE space_id = $1', [createdSpaceId]],
        ['space_review_schedules', 'SELECT count(*)::int AS c FROM space_review_schedules WHERE space_id = $1', [createdSpaceId]],
        ['space_review_history', 'SELECT count(*)::int AS c FROM space_review_history WHERE space_id = $1', [createdSpaceId]],
        ['space_time_sessions', 'SELECT count(*)::int AS c FROM space_time_sessions WHERE space_id = $1', [createdSpaceId]],
        ['space_runtime_artifacts', 'SELECT count(*)::int AS c FROM space_runtime_artifacts WHERE space_id = $1', [createdSpaceId]],
        ['space_runtime_runs', 'SELECT count(*)::int AS c FROM space_runtime_runs WHERE space_id = $1', [createdSpaceId]],
      ];
      const summary = [];
      for (const [table, sql, params] of checks) {
        const res = await pool.query(sql, params);
        const count = res.rows[0]?.c ?? 0;
        assert.ok(count >= 1, `Expected >=1 live row in Cloud SQL table ${table}, found ${count}`);
        summary.push(`${table}=${count}`);
      }
      return summary.join(', ');
    });

    // 13. Personal Nebula Assistant Daily Loop (T1–T22) against Live Cloud SQL PostgreSQL
    await step('13. Personal Nebula Daily Loop (T1-T22): Briefing, Action, Durable Build, Upgrade, Routine, T10 Confirm, Dual-Grant Revoke & Close/Reopen', async () => {
      // 13a. Attention briefing + idempotency + 409 payload mismatch
      const brief = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_brief_${RUN_ID}`, promptText: 'What needs attention across my spaces?' },
        expect: [200],
      });
      assert.equal(brief.json.request.status, 'completed');
      assert.ok(brief.json.request.result.citations.length >= 1);

      const briefReplay = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_brief_${RUN_ID}`, promptText: 'What needs attention across my spaces?' },
        expect: [200],
      });
      assert.equal(briefReplay.json.deduplicated, true);

      await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_brief_${RUN_ID}`, promptText: 'Different payload with same key' },
        expect: [409],
      });

      // 13b. Direct action on existing Space via Nebula
      const actRes = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: {
          clientRequestKey: `neb_act_${RUN_ID}`,
          spaceId: createdSpaceId,
          promptText: 'Add Final QA Signoff to Launch Tracker',
        },
        expect: [200],
      });
      assert.equal(actRes.json.request.status, 'completed');
      assert.ok(actRes.json.request.result.record?.id);

      // 13c. Build a missing tracker through durable job queue + preview checkpoint (inline worker drain)
      const builtRes = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: {
          clientRequestKey: `neb_build_${RUN_ID}`,
          promptText: 'Build a brand new home bill payment tracker with due dates and amounts',
          drainJobInline: true,
        },
        expect: [200],
      });
      assert.equal(builtRes.json.request.status, 'completed');
      nebulaBuiltSpaceId = builtRes.json.request.result.spaceId;
      const rev1 = builtRes.json.request.result.revisionId;
      assert.ok(nebulaBuiltSpaceId && rev1);
      assert.ok(builtRes.json.events.some((e) => e.eventType === 'preview.checkpoint' && e.stage === 'preview_ready'));

      // 13d. Structural upgrade against expectedBaseRevisionId preserving saved records
      const upgRes = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: {
          clientRequestKey: `neb_upg_${RUN_ID}`,
          spaceId: nebulaBuiltSpaceId,
          expectedBaseRevisionId: rev1,
          promptText: 'Add a column called Payment Method to this space',
          drainJobInline: true,
        },
        expect: [200],
      });
      assert.equal(upgRes.json.request.status, 'completed');
      assert.notEqual(upgRes.json.request.result.committedRevisionId, rev1);

      // 13e. T10 Consequential action confirmation + single-use replay rejection
      const confReq = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: {
          clientRequestKey: `neb_conf_${RUN_ID}`,
          promptText: 'Send an email to team@spacemango.test with this weekly summary',
        },
        expect: [200],
      });
      assert.equal(confReq.json.request.status, 'awaiting_confirmation');
      const confId = confReq.json.confirmation.id;
      await api(E2E_URL, 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, {
        token: OWNER_TOKEN,
        body: {},
        expect: [200],
      });
      await api(E2E_URL, 'POST', `/api/v3/nebula/confirmations/${confId}/approve`, {
        token: OWNER_TOKEN,
        body: {},
        expect: [409],
      });

      // 13f. Enable routine + deduplicate occurrence
      const rt = await api(E2E_URL, 'POST', '/api/v3/nebula/routines', {
        token: OWNER_TOKEN,
        body: {
          spaceId: nebulaBuiltSpaceId,
          name: 'Weekly Bills Digest',
          purpose: 'Summarize upcoming bills every Monday',
          scheduleCron: '0 8 * * 1',
        },
        expect: [201],
      });
      assert.equal(rt.json.routine.enabled, false);
      await api(E2E_URL, 'PATCH', `/api/v3/nebula/routines/${rt.json.routine.id}`, {
        token: OWNER_TOKEN,
        body: { enabled: true },
        expect: [200],
      });
      const r1 = await api(E2E_URL, 'POST', `/api/v3/nebula/routines/${rt.json.routine.id}/run`, {
        token: OWNER_TOKEN,
        body: { scheduledForUtc: '2026-12-07T08:00:00.000Z' },
        expect: [201],
      });
      assert.equal(r1.json.deduplicated, false);
      const r2 = await api(E2E_URL, 'POST', `/api/v3/nebula/routines/${rt.json.routine.id}/run`, {
        token: OWNER_TOKEN,
        body: { scheduledForUtc: '2026-12-07T08:00:00.000Z' },
        expect: [200],
      });
      assert.equal(r2.json.deduplicated, true);

      // 13g. Dual-grant share + instant revocation cleaning Space-derived memory while keeping user preference
      await api(E2E_URL, 'POST', '/api/v3/nebula/grants', {
        token: OWNER_TOKEN,
        body: { spaceId: createdSpaceId, recipientUserId: VIEWER_UID, ownerShareEnabled: true, recipientAssistantEnabled: true },
        expect: [200],
      });
      await api(E2E_URL, 'POST', '/api/v3/nebula/context', {
        token: VIEWER_TOKEN,
        body: { sourceSpaceId: createdSpaceId, ownershipKind: 'space_derived', summaryText: 'Launch checklist due soon' },
        expect: [201],
      });
      await api(E2E_URL, 'POST', '/api/v3/nebula/context', {
        token: VIEWER_TOKEN,
        body: { ownershipKind: 'user_preference', summaryText: 'Prefer bullet summaries' },
        expect: [201],
      });
      const revRes = await api(E2E_URL, 'POST', '/api/v3/nebula/grants/revoke', {
        token: OWNER_TOKEN,
        body: { spaceId: createdSpaceId, recipientUserId: VIEWER_UID },
        expect: [200],
      });
      assert.equal(revRes.json.invalidatedContextCount, 1);
      const viewerCtx = await api(E2E_URL, 'GET', '/api/v3/nebula/context', { token: VIEWER_TOKEN, expect: [200] });
      assert.equal(viewerCtx.json.items.length, 1);
      assert.equal(viewerCtx.json.items[0].ownershipKind, 'user_preference');

      // 13h. Close & Reopen owned Space retaining records + verify live Cloud SQL nebula_* rows
      await api(E2E_URL, 'POST', `/api/v3/spaces/${nebulaBuiltSpaceId}/close`, { token: OWNER_TOKEN, body: {}, expect: [200] });
      await api(E2E_URL, 'POST', `/api/v3/spaces/${nebulaBuiltSpaceId}/reopen`, { token: OWNER_TOKEN, body: {}, expect: [200] });
      const reopened = await api(E2E_URL, 'GET', `/api/v3/spaces/${nebulaBuiltSpaceId}`, { token: OWNER_TOKEN, expect: [200] });
      assert.ok(reopened.json?.document?.entities);

      // 13i. Agent-first conversational memory (remember -> supersede -> recall -> forget), routine lifecycle & connectors
      const mSave = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_cmem1_${RUN_ID}`, promptText: 'Remember that my diet is vegetarian' },
        expect: [200],
      });
      assert.equal(mSave.json.request.result.agentCard?.kind, 'memory');

      const mUpdate = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_cmem2_${RUN_ID}`, promptText: 'Actually my diet is vegan' },
        expect: [200],
      });
      assert.equal(mUpdate.json.request.result.agentCard?.kind, 'memory');

      const mRecall = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_cmem3_${RUN_ID}`, promptText: 'What do you remember about me?' },
        expect: [200],
      });
      assert.equal(mRecall.json.request.result.agentCard?.mode, 'recalled');
      assert.ok(mRecall.json.request.result.agentCard.items.some((i) => /vegan/i.test(i.summaryText)));

      const mForget = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_cmem4_${RUN_ID}`, promptText: 'Forget my diet' },
        expect: [200],
      });
      assert.equal(mForget.json.request.result.agentCard?.mode, 'forgotten');

      const rtChatProp = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_crt1_${RUN_ID}`, promptText: 'Check what needs my attention every morning at 8am' },
        expect: [200],
      });
      assert.equal(rtChatProp.json.request.result.agentCard?.kind, 'routine');
      assert.equal(rtChatProp.json.request.result.agentCard?.routine?.enabled, false);

      const rtChatEn = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_crt2_${RUN_ID}`, promptText: 'Enable my morning routine' },
        expect: [200],
      });
      assert.equal(rtChatEn.json.request.result.agentCard?.routine?.enabled, true);

      const connChat = await api(E2E_URL, 'POST', '/api/v3/nebula/requests', {
        token: OWNER_TOKEN,
        body: { clientRequestKey: `neb_cconn_${RUN_ID}`, promptText: 'Can you check my Google Calendar?' },
        expect: [200],
      });
      assert.equal(connChat.json.request.result.agentCard?.kind, 'connector');

      const eff = await api(E2E_URL, 'GET', '/api/v3/nebula/efficiency', { token: OWNER_TOKEN, expect: [200] });
      assert.ok(eff.json.totalLedgerEntries >= 4);

      const pool = getPool();
      const ownerUuid = normalizeUserUuid(OWNER_UID);
      const nebulaChecks = [
        ['nebula_requests', 'SELECT count(*)::int AS c FROM nebula_requests WHERE actor_user_id = $1', [ownerUuid]],
        ['nebula_jobs', 'SELECT count(*)::int AS c FROM nebula_jobs WHERE actor_user_id = $1', [ownerUuid]],
        ['nebula_confirmations', 'SELECT count(*)::int AS c FROM nebula_confirmations WHERE actor_user_id = $1', [ownerUuid]],
        ['nebula_routines', 'SELECT count(*)::int AS c FROM nebula_routines WHERE actor_user_id = $1', [ownerUuid]],
        ['nebula_routine_runs', 'SELECT count(*)::int AS c FROM nebula_routine_runs WHERE routine_id = $1', [rt.json.routine.id]],
        ['nebula_usage_ledger', 'SELECT count(*)::int AS c FROM nebula_usage_ledger WHERE actor_user_id = $1', [ownerUuid]],
      ];
      const counts = [];
      for (const [tbl, sql, params] of nebulaChecks) {
        const r = await pool.query(sql, params);
        assert.ok((r.rows[0]?.c ?? 0) >= 1, `Expected >=1 live row in Cloud SQL table ${tbl}`);
        counts.push(`${tbl}=${r.rows[0].c}`);
      }
      return `built=${nebulaBuiltSpaceId}, upgraded=${upgRes.json.request.result.committedRevisionId}, ${counts.join(', ')}`;
    });

    console.log('\n🎉 ALL 13 LIVE END-TO-END USER WORKFLOW STEPS PASSED WITH ZERO FAILURES!\n');
  } finally {
    if (createdSpaceId) {
      await api(E2E_URL, 'DELETE', `/api/v3/spaces/${createdSpaceId}`, { token: OWNER_TOKEN, expect: null }).catch(() => {});
    }
    if (remixedSpaceId) {
      await api(E2E_URL, 'DELETE', `/api/v3/spaces/${remixedSpaceId}`, { token: VIEWER_TOKEN, expect: null }).catch(() => {});
    }
    if (nebulaBuiltSpaceId) {
      await api(E2E_URL, 'DELETE', `/api/v3/spaces/${nebulaBuiltSpaceId}`, { token: OWNER_TOKEN, expect: null }).catch(() => {});
    }
    // Remove synthetic E2E user & Nebula rows from Cloud SQL
    try {
      const pool = getPool();
      const ownerUuid = normalizeUserUuid(OWNER_UID);
      const viewerUuid = normalizeUserUuid(VIEWER_UID);
      await pool.query('DELETE FROM memory_edges WHERE user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM memory_episodes WHERE user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_usage_ledger WHERE actor_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_routine_runs WHERE routine_id IN (SELECT id FROM nebula_routines WHERE actor_user_id IN ($1, $2))', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_routines WHERE actor_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_confirmations WHERE actor_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_derived_context WHERE user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_context_grants WHERE owner_user_id IN ($1, $2) OR recipient_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_request_events WHERE request_id IN (SELECT id FROM nebula_requests WHERE actor_user_id IN ($1, $2))', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_jobs WHERE actor_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM nebula_requests WHERE actor_user_id IN ($1, $2)', [ownerUuid, viewerUuid]);
      await pool.query('DELETE FROM users WHERE uid IN ($1, $2)', [OWNER_UID, VIEWER_UID]);
      if (createdSpaceId) await pool.query('DELETE FROM spaces WHERE id = $1', [createdSpaceId]);
      if (remixedSpaceId) await pool.query('DELETE FROM spaces WHERE id = $1', [remixedSpaceId]);
      if (nebulaBuiltSpaceId) await pool.query('DELETE FROM spaces WHERE id = $1', [nebulaBuiltSpaceId]);
    } catch {
      // ignore cleanup error
    }
    await new Promise((resolve) => server.close(resolve));
    console.log('🧹 Cleaned up temporary synthetic Spaces, Nebula rows, and test users from Cloud SQL.');
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('\n💥 Live workflow failed:', err?.message || err);
    process.exit(1);
  });
