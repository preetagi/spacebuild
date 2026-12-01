import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { createV3Router } from '../modules/v3/router.js';

async function requestJson(baseUrl, method, path, { actor = 'usr_john', body = null, headers = {} } = {}) {
  const reqHeaders = { ...headers };
  if (actor !== null) {
    reqHeaders['x-space-mango-actor'] = actor;
  }
  let payload;
  if (body !== null) {
    reqHeaders['content-type'] = 'application/json';
    payload = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });
  const text = await res.text();
  let json = null;
  if (text && (res.headers.get('content-type') || '').includes('application/json')) {
    json = JSON.parse(text);
  }
  return { status: res.status, headers: res.headers, text, json };
}

describe('Space Mango V3.1 Store & Router', () => {
  let store;
  let server;
  let baseUrl;

  beforeEach(async () => {
    store = createV3SpaceStore({ seedSamples: true });
    const handleV3 = createV3Router({ store });
    server = http.createServer(async (req, res) => {
      const url = new URL(req.url || '/', 'http://localhost');
      const handled = await handleV3(req, res, url);
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'UNHANDLED' }));
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterEach(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it('1. enforces strict server-side Card and Entity ACLs between Owner and Staff', async () => {
    // Owner sees both crd_stock and crd_profit
    const ownerRes = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_john',
    });
    assert.equal(ownerRes.status, 200);
    assert.equal(ownerRes.json.space.role, 'owner');
    const ownerCardIds = ownerRes.json.space.cards.map((c) => c.id);
    assert.deepEqual(ownerCardIds, ['crd_stock', 'crd_profit']);
    assert.ok(ownerRes.json.space.entities.ent_orders);

    // Staff sees ONLY crd_stock; crd_profit and ent_orders are stripped
    const staffRes = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_ravi',
    });
    assert.equal(staffRes.status, 200);
    assert.equal(staffRes.json.space.role, 'member');
    const staffCardIds = staffRes.json.space.cards.map((c) => c.id);
    assert.deepEqual(staffCardIds, ['crd_stock']);
    assert.equal(staffRes.json.space.entities.ent_orders, undefined);

    // Staff can read & write ent_inventory (via crd_stock 'use' access)
    const staffInvRes = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_inventory/records',
      { actor: 'usr_ravi' }
    );
    assert.equal(staffInvRes.status, 200);
    assert.ok(staffInvRes.json.records.length >= 2);

    // Staff receives 403 when directly requesting ent_orders or its CSV export or crd_profit reactions
    const staffOrdersRes = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      { actor: 'usr_ravi' }
    );
    assert.equal(staffOrdersRes.status, 403);

    const staffOrderCreateRes = await requestJson(
      baseUrl,
      'POST',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      { actor: 'usr_ravi', body: { fld_supplier: 'Acme', fld_amount: 100 } }
    );
    assert.equal(staffOrderCreateRes.status, 403);

    const staffCsvRes = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/export.csv',
      { actor: 'usr_ravi' }
    );
    assert.equal(staffCsvRes.status, 403);

    const staffProfitReaction = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/reactions?cardId=crd_profit',
      { actor: 'usr_ravi' }
    );
    assert.equal(staffProfitReaction.status, 403);
  });

  it('2. evaluates deterministic approvalRules AST, routes to cross-space inbox, blocks staff approval (403), and commits on owner approval', async () => {
    const beforeOrders = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      { actor: 'usr_john' }
    );
    const initialCount = beforeOrders.json.records.length;

    // Submit $650 order -> triggers rule_high_order (amount > 500)
    const submitRes = await requestJson(
      baseUrl,
      'POST',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      {
        actor: 'usr_john',
        body: { fld_supplier: 'Mango Wholesale Co', fld_amount: 650, idempotencyKey: 'ord-650' },
      }
    );
    assert.equal(submitRes.status, 201);
    assert.equal(submitRes.json.status, 'awaiting_approval');
    const taskId = submitRes.json.task.id;
    assert.ok(taskId);

    // Record must NOT be committed while awaiting approval
    const midOrders = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      { actor: 'usr_john' }
    );
    assert.equal(midOrders.json.records.length, initialCount);

    // Appears in John's cross-space inbox notifications
    const johnInbox = await requestJson(baseUrl, 'GET', '/api/v3/inbox/notifications', {
      actor: 'usr_john',
    });
    assert.equal(johnInbox.status, 200);
    assert.ok(johnInbox.json.notifications.some((n) => n.id === taskId));

    // Staff has 0 pending owner approvals and receives 403 if attempting to approve
    const raviInbox = await requestJson(baseUrl, 'GET', '/api/v3/inbox/notifications', {
      actor: 'usr_ravi',
    });
    assert.equal(raviInbox.status, 200);
    assert.equal(raviInbox.json.notifications.length, 0);

    const raviApproveRes = await requestJson(baseUrl, 'POST', `/api/v3/tasks/${taskId}/approve`, {
      actor: 'usr_ravi',
      body: { note: 'Trying to approve' },
    });
    assert.equal(raviApproveRes.status, 403);

    // Owner approves -> record commits cleanly & receipt is stamped
    const johnApproveRes = await requestJson(baseUrl, 'POST', `/api/v3/tasks/${taskId}/approve`, {
      actor: 'usr_john',
      body: { note: 'Approved for weekly restock' },
    });
    assert.equal(johnApproveRes.status, 200);
    assert.equal(johnApproveRes.json.task.status, 'completed');
    assert.equal(johnApproveRes.json.task.receipt.outcome, 'approved');
    assert.equal(johnApproveRes.json.record.values.fld_amount, 650);
    assert.equal(johnApproveRes.json.record.record_version, 1);

    // Record is now visible in ent_orders
    const afterOrders = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_orders/records',
      { actor: 'usr_john' }
    );
    assert.equal(afterOrders.json.records.length, initialCount + 1);
  });

  it('3. keeps staff on rev_1 during Draft -> Publish until rev_2 is published, and Rollback restores rev_1', async () => {
    const ownerSpace = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_john',
    });
    assert.equal(ownerSpace.json.space.publishedRevisionId, 'rev_1');

    // Save draft rev_2 with updated Space name
    const nextDoc = structuredClone(ownerSpace.json.space);
    nextDoc.name = "John's Super Grocery v2";
    const draftRes = await requestJson(baseUrl, 'PUT', '/api/v3/spaces/spc_grocery_01/draft', {
      actor: 'usr_john',
      body: nextDoc,
    });
    assert.equal(draftRes.status, 200);
    assert.equal(draftRes.json.draft.draftRevisionId, 'rev_2');
    assert.equal(draftRes.json.draft.publishedRevisionId, 'rev_1');

    // Staff still sees rev_1 and original name
    const staffBeforePublish = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_ravi',
    });
    assert.equal(staffBeforePublish.status, 200);
    assert.equal(staffBeforePublish.json.space.revisionId, 'rev_1');
    assert.equal(staffBeforePublish.json.space.name, "John's Grocery Store");
    assert.equal(staffBeforePublish.json.space.draftRevisionId, null);

    // Staff cannot publish (403)
    const staffPublish = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/publish', {
      actor: 'usr_ravi',
      body: {},
    });
    assert.equal(staffPublish.status, 403);

    // Owner publishes rev_2
    const publishRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/publish', {
      actor: 'usr_john',
      body: {},
    });
    assert.equal(publishRes.status, 200);
    assert.equal(publishRes.json.space.revisionId, 'rev_2');
    assert.equal(publishRes.json.space.name, "John's Super Grocery v2");

    // Staff now sees rev_2
    const staffAfterPublish = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_ravi',
    });
    assert.equal(staffAfterPublish.json.space.revisionId, 'rev_2');
    assert.equal(staffAfterPublish.json.space.name, "John's Super Grocery v2");

    // Rollback to rev_1
    const rollbackRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/rollback', {
      actor: 'usr_john',
      body: { revisionId: 'rev_1' },
    });
    assert.equal(rollbackRes.status, 200);
    assert.equal(rollbackRes.json.space.revisionId, 'rev_1');
    assert.equal(rollbackRes.json.space.name, "John's Grocery Store");

    const staffAfterRollback = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01', {
      actor: 'usr_ravi',
    });
    assert.equal(staffAfterRollback.json.space.revisionId, 'rev_1');
    assert.equal(staffAfterRollback.json.space.name, "John's Grocery Store");
  });

  it('4. stores only SHA-256 token_hash for share links, resolves safely, and remixes cleanly with zero private data or private cards', async () => {
    const shareRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/share-links', {
      actor: 'usr_john',
      body: { access: 'view', remixable: true, expiresInHours: 24 },
    });
    assert.equal(shareRes.status, 201);
    const { link, token } = shareRes.json;
    assert.ok(token);
    assert.equal('token' in link, false);

    const expectedHash = crypto.createHash('sha256').update(token).digest('hex');
    const storedMeta = store._inspectShareLinkHash(link.id);
    assert.equal(storedMeta.token_hash, expectedHash);
    assert.equal(storedMeta.hasRawToken, false);

    // Public resolve filters out private crd_profit and ent_orders
    const resolveRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.equal(resolveRes.status, 200);
    assert.deepEqual(
      resolveRes.json.cards.map((c) => c.id),
      ['crd_stock']
    );
    assert.equal(resolveRes.json.entities.ent_orders, undefined);

    // Remix ("Make it yours") as a brand-new user usr_maya
    const remixRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${token}/remix`, {
      actor: 'usr_maya',
      body: { name: "Maya's Corner Mart" },
    });
    assert.equal(remixRes.status, 201);
    const remixed = remixRes.json.space;
    assert.notEqual(remixed.spaceId, 'spc_grocery_01');
    assert.equal(remixed.name, "Maya's Corner Mart");
    assert.equal(remixed.role, 'owner');
    // Zero owner-only private cards
    assert.deepEqual(
      remixed.cards.map((c) => c.id),
      ['crd_stock']
    );
    assert.equal(remixed.entities.ent_orders, undefined);

    // Zero private records carried over into the remixed space
    const remixedInv = await requestJson(
      baseUrl,
      'GET',
      `/api/v3/spaces/${remixed.spaceId}/entities/ent_inventory/records`,
      { actor: 'usr_maya' }
    );
    assert.equal(remixedInv.status, 200);
    assert.equal(remixedInv.json.records.length, 0);
  });

  it('5. persists social reactions (🎉, 🙌) and returns aggregated counts', async () => {
    const r1 = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/reactions', {
      actor: 'usr_ravi',
      body: { cardId: 'crd_stock', emoji: '🎉' },
    });
    assert.equal(r1.status, 201);
    assert.equal(r1.json.counts['🎉'], 1);

    const r2 = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/reactions', {
      actor: 'usr_john',
      body: { cardId: 'crd_stock', emoji: '🎉' },
    });
    assert.equal(r2.status, 201);
    assert.equal(r2.json.counts['🎉'], 2);

    const r3 = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/reactions', {
      actor: 'usr_rahul',
      body: { cardId: 'crd_stock', emoji: '🙌' },
    });
    assert.equal(r3.status, 201);
    assert.deepEqual(r3.json.counts, { '🎉': 2, '🙌': 1 });
    assert.equal(r3.json.total, 3);

    const listRes = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/reactions?cardId=crd_stock',
      { actor: 'usr_ravi' }
    );
    assert.equal(listRes.status, 200);
    assert.deepEqual(listRes.json.counts, { '🎉': 2, '🙌': 1 });
    assert.equal(listRes.json.total, 3);
  });

  it('6. enforces personal Nebula thread privacy (403 to others) and preserves turns across mid-chat Space switches', async () => {
    // Create personal thread for John
    const threadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { scope: 'personal', title: 'Morning Ops Chat' },
    });
    assert.equal(threadRes.status, 201);
    const threadId = threadRes.json.thread.id;

    // Turn 1 while in Grocery Space
    const t1 = await requestJson(baseUrl, 'POST', `/api/v3/nebula/threads/${threadId}/turns`, {
      actor: 'usr_john',
      body: {
        content: 'What items expire in 3 days?',
        activeSpaceId: 'spc_grocery_01',
        openCardIds: ['crd_stock', 'crd_profit'],
      },
    });
    assert.equal(t1.status, 201);
    assert.equal(t1.json.message.activeSpaceId, 'spc_grocery_01');

    // Turn 2 after switching to Health & Meals mid-chat
    const t2 = await requestJson(baseUrl, 'POST', `/api/v3/nebula/threads/${threadId}/turns`, {
      actor: 'usr_john',
      body: {
        content: 'Log my breakfast calories too.',
        activeSpaceId: 'spc_health_01',
        openCardIds: ['crd_meals'],
      },
    });
    assert.equal(t2.status, 201);
    assert.equal(t2.json.message.activeSpaceId, 'spc_health_01');

    // John sees both user turns AND persisted assistant replies with preserved activeSpaceId metadata
    const johnMsgs = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadId}/messages`, {
      actor: 'usr_john',
    });
    assert.equal(johnMsgs.status, 200);
    const userMsgs = johnMsgs.json.messages.filter((m) => m.role === 'user');
    const assistantMsgs = johnMsgs.json.messages.filter((m) => m.role === 'assistant');
    assert.equal(userMsgs.length, 2);
    assert.equal(assistantMsgs.length, 2);
    assert.equal(userMsgs[0].activeSpaceId, 'spc_grocery_01');
    assert.equal(userMsgs[1].activeSpaceId, 'spc_health_01');

    // Ravi cannot list, read, or append to John's personal thread (403)
    const raviThreads = await requestJson(baseUrl, 'GET', '/api/v3/nebula/threads', {
      actor: 'usr_ravi',
    });
    assert.equal(raviThreads.status, 200);
    assert.equal(raviThreads.json.threads.some((t) => t.id === threadId), false);

    const raviRead = await requestJson(baseUrl, 'GET', `/api/v3/nebula/threads/${threadId}/messages`, {
      actor: 'usr_ravi',
    });
    assert.equal(raviRead.status, 403);

    const raviTurn = await requestJson(baseUrl, 'POST', `/api/v3/nebula/threads/${threadId}/turns`, {
      actor: 'usr_ravi',
      body: { content: 'Snooping' },
    });
    assert.equal(raviTurn.status, 403);
  });

  it('7. supports deterministic $0-LLM queries, optimistic locking (409), soft delete, CSV export, and 256KB body cap', async () => {
    // Run relative-date query qry_expiring_3d
    const queryRes = await requestJson(
      baseUrl,
      'POST',
      '/api/v3/spaces/spc_grocery_01/queries/qry_expiring_3d/run',
      { actor: 'usr_ravi', body: {} }
    );
    assert.equal(queryRes.status, 200);
    assert.equal(queryRes.json.value, 1);

    // Create inventory record as Ravi, then test optimistic lock conflict (409)
    const createInv = await requestJson(
      baseUrl,
      'POST',
      '/api/v3/spaces/spc_grocery_01/entities/ent_inventory/records',
      {
        actor: 'usr_ravi',
        body: { fld_item_name: 'Oat Milk', fld_category: 'Dairy', fld_qty: 10 },
      }
    );
    assert.equal(createInv.status, 201);
    const rec = createInv.json.record;
    assert.equal(rec.created_by, 'Ravi');
    assert.equal(rec.record_version, 1);

    // Valid update with expectedVersion: 1
    const patchOk = await requestJson(
      baseUrl,
      'PATCH',
      `/api/v3/spaces/spc_grocery_01/entities/ent_inventory/records/${rec.id}`,
      {
        actor: 'usr_john',
        body: { values: { fld_qty: 8 }, expectedVersion: 1 },
      }
    );
    assert.equal(patchOk.status, 200);
    assert.equal(patchOk.json.record.record_version, 2);
    assert.equal(patchOk.json.record.updated_by, 'John');

    // Stale expectedVersion: 1 -> 409 Conflict
    const patchStale = await requestJson(
      baseUrl,
      'PATCH',
      `/api/v3/spaces/spc_grocery_01/entities/ent_inventory/records/${rec.id}`,
      {
        actor: 'usr_ravi',
        body: { values: { fld_qty: 5 }, expectedVersion: 1 },
      }
    );
    assert.equal(patchStale.status, 409);

    // CSV export for authorized entity
    const csvRes = await requestJson(
      baseUrl,
      'GET',
      '/api/v3/spaces/spc_grocery_01/entities/ent_inventory/export.csv',
      { actor: 'usr_ravi' }
    );
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));
    assert.ok(csvRes.text.includes('Oat Milk'));

    // Soft delete
    const delRes = await requestJson(
      baseUrl,
      'DELETE',
      `/api/v3/spaces/spc_grocery_01/entities/ent_inventory/records/${rec.id}`,
      { actor: 'usr_ravi' }
    );
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.status, 'archived');

    // Oversized body > 256KB rejected with 413
    const hugeBody = JSON.stringify({ name: 'x'.repeat(270 * 1024) });
    const oversizedRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: hugeBody,
    });
    assert.equal(oversizedRes.status, 413);
  });

  it('8. supports manual $0-LLM Card creation (doc, tracker, checklist) and blocks unauthorized members', async () => {
    // John creates a manual Doc card
    const docRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_john',
      body: { kind: 'doc', title: 'Supplier Directory', icon: 'file-text' },
    });
    assert.equal(docRes.status, 201);
    assert.equal(docRes.json.card.kind, 'doc');
    assert.equal(docRes.json.card.title, 'Supplier Directory');
    assert.ok(docRes.json.card.docId);
    assert.equal(docRes.json.doc.id, docRes.json.card.docId);
    assert.equal(docRes.json.doc.title, 'Supplier Directory');

    // John creates a manual Tracker card
    const trackerRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_john',
      body: {
        kind: 'tracker',
        title: 'Daily Waste',
        icon: 'trash-2',
        fields: [
          { name: 'item', type: 'text', label: 'Item Name' },
          { name: 'cost', type: 'number', label: 'Waste Cost' },
        ],
      },
    });
    assert.equal(trackerRes.status, 201);
    assert.equal(trackerRes.json.card.kind, 'tracker');
    assert.equal(trackerRes.json.card.title, 'Daily Waste');
    assert.ok(trackerRes.json.entity);
    assert.equal(trackerRes.json.entity.name, 'Daily Waste');
    assert.ok(Object.values(trackerRes.json.entity.fields).some((f) => f.slug === 'cost' || f.name === 'cost'));

    // John creates a manual Checklist card
    const checkRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_john',
      body: { kind: 'checklist', title: 'Closing Routine', icon: 'check-square' },
    });
    assert.equal(checkRes.status, 201);
    assert.equal(checkRes.json.card.kind, 'checklist');
    assert.equal(checkRes.json.card.title, 'Closing Routine');
    assert.ok(Object.values(checkRes.json.entity.fields).some((f) => (f.slug === 'done' || f.name === 'done') && f.type === 'boolean'));

    // Ravi (staff member without shaper role) is blocked with 403
    const raviForbidden = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_ravi',
      body: { kind: 'doc', title: 'Sneaky Notes' },
    });
    assert.equal(raviForbidden.status, 403);
  });

  it('9. Living Docs: supports CRUD, optimistic concurrency (409), and server-side ACL embed redaction', async () => {
    // Create doc card
    const createRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_john',
      body: { kind: 'doc', title: 'Executive Operations Brief', icon: 'file-text' },
    });
    assert.equal(createRes.status, 201);
    const docId = createRes.json.doc.id;

    // Get initial doc
    const getRes = await requestJson(baseUrl, 'GET', `/api/v3/spaces/spc_grocery_01/docs/${docId}`, {
      actor: 'usr_john',
    });
    assert.equal(getRes.status, 200);
    assert.equal(getRes.json.record_version, 1);

    // Patch doc with embedded profit card (restricted to owner)
    const patchRes = await requestJson(baseUrl, 'PATCH', `/api/v3/spaces/spc_grocery_01/docs/${docId}`, {
      actor: 'usr_john',
      body: {
        title: 'Executive Operations Brief v2',
        markdown: '# Confidential Financials\n\nProfit data linked below.',
        doc_json: {
          type: 'doc',
          content: [
            { type: 'paragraph', text: 'Sensitive operational metrics:' },
            {
              type: 'spaceEmbed',
              attrs: { cardId: 'crd_profit', entityId: 'ent_orders', viewType: 'table' },
            },
          ],
        },
        expectedVersion: 1,
      },
    });
    assert.equal(patchRes.status, 200);
    assert.equal(patchRes.json.record_version, 2);
    assert.equal(patchRes.json.title, 'Executive Operations Brief v2');

    // Optimistic locking conflict (expectedVersion: 1 is now stale) -> 409
    const conflictRes = await requestJson(baseUrl, 'PATCH', `/api/v3/spaces/spc_grocery_01/docs/${docId}`, {
      actor: 'usr_john',
      body: { title: 'Stale Edit', expectedVersion: 1 },
    });
    assert.equal(conflictRes.status, 409);

    // John (owner) reads doc: embed is preserved
    const johnRead = await requestJson(baseUrl, 'GET', `/api/v3/spaces/spc_grocery_01/docs/${docId}`, {
      actor: 'usr_john',
    });
    assert.equal(johnRead.status, 200);
    const johnEmbed = johnRead.json.doc_json.content.find((n) => n.type === 'spaceEmbed');
    assert.ok(johnEmbed);
    assert.equal(johnEmbed.attrs.cardId, 'crd_profit');

    // Ravi (staff member with no access to crd_profit) reads doc: embed is server-side REDACTED
    const raviRead = await requestJson(baseUrl, 'GET', `/api/v3/spaces/spc_grocery_01/docs/${docId}`, {
      actor: 'usr_ravi',
    });
    assert.equal(raviRead.status, 200);
    const raviEmbed = raviRead.json.doc_json.content.find((n) => JSON.stringify(n).includes('restricted') || n.type === 'embed_placeholder');
    assert.ok(raviEmbed, 'Embed must be replaced with restricted placeholder for unauthorized viewer');
  });

  it('10. Sub-Agent runtime: non-blocking dispatch, active job listing, cancellation, and Code Mode execution', async () => {
    // Config endpoint advertising all V3 features
    const cfgRes = await requestJson(baseUrl, 'GET', '/api/v3/config', { actor: 'usr_john' });
    assert.equal(cfgRes.status, 200);
    assert.equal(cfgRes.json.features.codemode, true);
    assert.equal(cfgRes.json.features.docs, true);
    assert.equal(cfgRes.json.features.memory, true);

    // Create an initial parent job to keep queue active
    const parentJob = store.createSubAgentJob({ id: 'usr_john', name: 'John' }, {
      kind: 'builder_subagent',
      progressStage: 'planning',
    });

    // Dispatch async builder job via POST /api/v3/spaces with { async: true, dependsOnTaskId: parentJob.id }
    const buildRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: { async: true, prompt: 'A cozy tea boutique inventory tracker', icon: 'coffee', dependsOnTaskId: parentJob.id },
    });
    assert.equal(buildRes.status, 202);
    assert.equal(buildRes.json.status, 'building');
    const taskId = buildRes.json.task.id;
    assert.ok(taskId);

    // Active jobs listing includes running build
    const activeJobs = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor: 'usr_john' });
    assert.equal(activeJobs.status, 200);
    assert.ok(activeJobs.json.jobs.some((j) => j.id === taskId));

    // Cancel running task
    const cancelRes = await requestJson(baseUrl, 'POST', `/api/v3/tasks/${taskId}/cancel`, {
      actor: 'usr_john',
      body: { note: 'No longer needed' },
    });
    assert.equal(cancelRes.status, 200);
    assert.equal(cancelRes.json.task.status, 'cancelled');

    // Active jobs no longer contains cancelled task
    const activeAfterCancel = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor: 'usr_john' });
    assert.equal(activeAfterCancel.status, 200);
    assert.equal(activeAfterCancel.json.jobs.some((j) => j.id === taskId), false);

    // Code Mode Analyst execution returns 200 with started status
    const codeModeRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/codemode/run', {
      actor: 'usr_john',
      body: { prompt: 'Analyze inventory stock value and reorder risks' },
    });
    assert.equal(codeModeRes.status, 200);
    assert.equal(codeModeRes.json.status, 'started');
    assert.ok(codeModeRes.json.task.id);
  });

  it('11. Temporal Hybrid Memory: stores preferences, supports bi-temporal supersession, and principles management', async () => {
    // Add memory principle via store
    const ep1 = store.rememberEpisode({ id: 'usr_john', name: 'John' }, {
      content: 'I prefer clean linen theme and compact row layout',
      spaceId: 'spc_grocery_01',
      kind: 'preference',
    });
    assert.ok(ep1.id);
    assert.equal(ep1.superseded_by_id, null);

    // List memory principles
    const listRes = await requestJson(baseUrl, 'GET', '/api/v3/memory/principles', { actor: 'usr_john' });
    assert.equal(listRes.status, 200);
    assert.ok(listRes.json.principles.some((p) => p.content.includes('clean linen theme')));

    // Supersede with updated preference
    const ep2 = store.rememberEpisode({ id: 'usr_john', name: 'John' }, {
      content: 'Actually prefer dark studio theme now',
      spaceId: 'spc_grocery_01',
      kind: 'preference',
      supersedesId: ep1.id,
    });
    assert.ok(ep2.id);

    // Verify ep1 in store memory is updated with bi-temporal supersession
    const searchRes = store.searchMemory({ id: 'usr_john', name: 'John' }, 'clean linen', { includeSuperseded: true });
    assert.equal(searchRes.length, 1);
    assert.equal(searchRes[0].superseded_by_id, ep2.id);
    assert.ok(searchRes[0].valid_to);

    // Delete principle via DELETE /api/v3/memory/principles/:id
    const delRes = await requestJson(baseUrl, 'DELETE', `/api/v3/memory/principles/${ep2.id}`, {
      actor: 'usr_john',
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.json.success, true);
  });

  it('12. Space Desk State with Living Tiles (minimizedCardIds), draft discard, card permissions, and AI task execution', async () => {
    // Update Desk State with Living Tiles (minimizedCardIds)
    const deskPatch = await requestJson(baseUrl, 'PATCH', '/api/v3/spaces/spc_grocery_01/desk', {
      actor: 'usr_john',
      body: {
        openCardIds: ['crd_profit'],
        minimizedCardIds: ['crd_stock'],
      },
    });
    assert.equal(deskPatch.status, 200);
    assert.deepEqual(deskPatch.json.deskState.minimizedCardIds, ['crd_stock']);
    assert.deepEqual(deskPatch.json.deskState.openCardIds, ['crd_profit']);

    // Get Desk State via GET /api/v3/spaces/:spaceId/desk
    const deskGet = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01/desk', {
      actor: 'usr_john',
    });
    assert.equal(deskGet.status, 200);
    assert.deepEqual(deskGet.json.deskState.minimizedCardIds, ['crd_stock']);

    // Update Card Permissions
    const permPatch = await requestJson(baseUrl, 'PATCH', '/api/v3/spaces/spc_grocery_01/cards/crd_stock/permissions', {
      actor: 'usr_john',
      body: { permissions: { member: 'shape' } },
    });
    assert.equal(permPatch.status, 200);
    assert.equal(permPatch.json.card.permissions.member, 'shape');

    // Save and Discard Draft
    const draftSave = await requestJson(baseUrl, 'PUT', '/api/v3/spaces/spc_grocery_01/draft', {
      actor: 'usr_john',
      body: { name: 'Supermarket Operations v2 Draft' },
    });
    assert.equal(draftSave.status, 200);
    assert.equal(draftSave.json.hasDraft, true);

    const draftDiscard = await requestJson(baseUrl, 'DELETE', '/api/v3/spaces/spc_grocery_01/draft', {
      actor: 'usr_john',
    });
    assert.equal(draftDiscard.status, 200);
    assert.equal(draftDiscard.json.space.hasDraft, false);

    // AI Tasks Run
    const aiTaskRun = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/ai-tasks/ai_scan_invoice/run', {
      actor: 'usr_john',
      body: { input: {} },
    });
    assert.equal(aiTaskRun.status, 200);
    assert.ok(aiTaskRun.json.result);
  });

  it('13. satisfies exact frontend Day-0 Space creation ({ prompt }), computed queries, ReactionSummary, and Nebula { message } cold-start recovery', async () => {
    // Frontend Day-0 prompt-based Space creation returns full SpaceDetailResponse
    const created = await requestJson(baseUrl, 'POST', '/api/v3/spaces', {
      actor: 'usr_john',
      body: { prompt: 'Organize my weekend coastal trip' },
    });
    assert.equal(created.status, 201);
    assert.ok(created.json.space.id);
    assert.equal(created.json.space.id, created.json.space.spaceId);
    assert.ok(created.json.document);
    assert.ok(created.json.document.cards.length >= 1);
    assert.ok(Array.isArray(created.json.document.cards[0].views[0].blocks));
    assert.ok(created.json.desk);
    const firstQueryId = Object.keys(created.json.queries)[0];
    assert.equal(typeof created.json.queries[firstQueryId].value, 'number');
    const firstCardId = created.json.document.cards[0].id;
    assert.equal(typeof created.json.reactionsByCard[firstCardId].totalCheers, 'number');

    // Frontend toggleReaction returns { summary: ReactionSummary }
    const rxn = await requestJson(baseUrl, 'POST', `/api/v3/spaces/${created.json.space.id}/reactions`, {
      actor: 'usr_john',
      body: { cardId: firstCardId, emoji: '🥭', cheer: true },
    });
    assert.equal(rxn.status, 201);
    assert.equal(rxn.json.summary.counts['🥭'], 1);
    assert.equal(rxn.json.summary.totalCheers, 1);

    // Frontend sendNebulaTurn sends { message, threadId } — NEVER returns INVALID_MESSAGE_CONTENT even on stale threadId
    const turn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId: 'thr_stale_after_coldstart',
        message: 'Hello Nebula, ready to plan my trip!',
        activeSpaceId: created.json.space.id,
        openCardIds: [firstCardId],
      },
    });
    assert.equal(turn.status, 201);
    assert.equal(typeof turn.json.reply, 'string');
    assert.ok(turn.json.reply.length > 0);
    assert.ok(turn.json.threadId);

    // Inbox notifications includes pendingApprovalsCount
    const inbox = await requestJson(baseUrl, 'GET', '/api/v3/inbox/notifications', {
      actor: 'usr_john',
    });
    assert.equal(inbox.status, 200);
    assert.equal(typeof inbox.json.pendingApprovalsCount, 'number');
  });

  it('14. builds a "baby vaccine space" via Nebula background sub-agent and passes full Create/Read/Update/Delete CRUD', async () => {
    // User asks Nebula on Day-0 to build a baby vaccine space
    const turn = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        message: 'building baby vaccine space',
        activeSpaceId: null,
        openCardIds: [],
      },
    });
    assert.equal(turn.status, 201);
    assert.ok(Array.isArray(turn.json.dispatchedJobs));
    assert.equal(turn.json.dispatchedJobs.length, 1);
    const jobId = turn.json.dispatchedJobs[0].id;

    // Poll active jobs until background build completes
    let completedJob = null;
    for (let i = 0; i < 40; i++) {
      const jobsRes = await requestJson(baseUrl, 'GET', '/api/v3/jobs/active', { actor: 'usr_john' });
      assert.equal(jobsRes.status, 200);
      const found = jobsRes.json.jobs.find((j) => j.id === jobId);
      if (found && found.status === 'completed') {
        completedJob = found;
        break;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.ok(completedJob, 'Background builder job must complete');
    assert.ok(completedJob.spaceId, 'Completed job must include created spaceId');

    // Open newly created Baby Vaccine Space
    const spaceRes = await requestJson(baseUrl, 'GET', `/api/v3/spaces/${completedJob.spaceId}`, {
      actor: 'usr_john',
    });
    assert.equal(spaceRes.status, 200);
    const doc = spaceRes.json.document;
    assert.ok(doc.cards.length >= 1);
    assert.ok(doc.cards[0].views[0].blocks.length >= 2, 'Overview card must have renderable blocks');

    // Full Record CRUD on the synthesized entity (relative to any starter seedRecords)
    const entityId = Object.keys(doc.entities)[0];
    const entity = doc.entities[entityId];
    const firstFieldId = Object.keys(entity.fields)[0];
    const secondFieldId = Object.keys(entity.fields)[1];
    const baselineCount = Array.isArray(spaceRes.json.recordsByEntity?.[entityId])
      ? spaceRes.json.recordsByEntity[entityId].length
      : 0;
    assert.ok(baselineCount >= 1, 'Newly built Space should include starter records');

    // CREATE
    const secondField = secondFieldId ? entity.fields[secondFieldId] : null;
    const secondVal = secondField?.options?.[0] || 'In Progress';
    const createRec = await requestJson(
      baseUrl,
      'POST',
      `/api/v3/spaces/${completedJob.spaceId}/entities/${entityId}/records`,
      {
        actor: 'usr_john',
        body: { values: { [firstFieldId]: 'BCG Birth Dose', ...(secondFieldId ? { [secondFieldId]: secondVal } : {}) } },
      }
    );
    assert.equal(createRec.status, 201);
    assert.equal(createRec.json.status, 'saved');
    const recId = createRec.json.record.id;

    // READ
    const readRecs = await requestJson(
      baseUrl,
      'GET',
      `/api/v3/spaces/${completedJob.spaceId}/entities/${entityId}/records`,
      { actor: 'usr_john' }
    );
    assert.equal(readRecs.status, 200);
    assert.equal(readRecs.json.records.length, baselineCount + 1);
    const createdRow = readRecs.json.records.find((r) => r.id === recId);
    assert.ok(createdRow, 'Created record must be present in readback');
    assert.equal(createdRow.values[firstFieldId], 'BCG Birth Dose');

    // UPDATE
    const updateRec = await requestJson(
      baseUrl,
      'PATCH',
      `/api/v3/spaces/${completedJob.spaceId}/entities/${entityId}/records/${recId}`,
      {
        actor: 'usr_john',
        body: { values: { [firstFieldId]: 'BCG Birth Dose (Given)' }, expectedVersion: 1 },
      }
    );
    assert.equal(updateRec.status, 200);
    assert.equal(updateRec.json.record.values[firstFieldId], 'BCG Birth Dose (Given)');
    assert.equal(updateRec.json.record.record_version, 2);

    // DELETE
    const delRec = await requestJson(
      baseUrl,
      'DELETE',
      `/api/v3/spaces/${completedJob.spaceId}/entities/${entityId}/records/${recId}`,
      { actor: 'usr_john' }
    );
    assert.equal(delRec.status, 200);
    assert.equal(delRec.json.deletedId, recId);

    const afterDel = await requestJson(
      baseUrl,
      'GET',
      `/api/v3/spaces/${completedJob.spaceId}/entities/${entityId}/records`,
      { actor: 'usr_john' }
    );
    assert.equal(afterDel.json.records.length, baselineCount);

    // Living Doc Read & Update CRUD
    const docId = Object.keys(doc.docs || {})[0];
    if (docId) {
      const docGet = await requestJson(baseUrl, 'GET', `/api/v3/spaces/${completedJob.spaceId}/docs/${docId}`, {
        actor: 'usr_john',
      });
      assert.equal(docGet.status, 200);
      const docPatch = await requestJson(baseUrl, 'PATCH', `/api/v3/spaces/${completedJob.spaceId}/docs/${docId}`, {
        actor: 'usr_john',
        body: { markdownCache: '# Pediatrician Notes\n- Keep fever drops handy', expectedVersion: 1 },
      });
      assert.equal(docPatch.status, 200);
      assert.equal(docPatch.json.record_version, 2);
    }
  });

  it('15. supports multi-user invite/role/removal, unauthenticated share resolve, and joinViaShareToken', async () => {
    // Owner invites usr_alice as editor
    const inviteRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/members', {
      actor: 'usr_john',
      body: { email: 'alice@mango.test', userId: 'usr_alice', name: 'Alice', role: 'editor' },
    });
    assert.equal(inviteRes.status, 201);
    const alice = inviteRes.json.members.find((m) => m.userId === 'usr_alice');
    assert.equal(alice?.role, 'editor');

    // Non-owner / staff cannot invite
    const forbiddenInvite = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/members', {
      actor: 'usr_ravi',
      body: { email: 'bob@mango.test', userId: 'usr_bob', role: 'member' },
    });
    assert.equal(forbiddenInvite.status, 403);

    // Owner demotes Alice to viewer
    const rolePatch = await requestJson(
      baseUrl,
      'PATCH',
      '/api/v3/spaces/spc_grocery_01/members/usr_alice',
      { actor: 'usr_john', body: { role: 'viewer' } }
    );
    assert.equal(rolePatch.status, 200);
    assert.equal(rolePatch.json.members.find((m) => m.userId === 'usr_alice')?.role, 'viewer');

    // Owner creates share link, and unauthenticated visitor resolves it (actor: null -> no actor header)
    const shareRes = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/share-links', {
      actor: 'usr_john',
      body: { access: 'use', remixable: true },
    });
    assert.equal(shareRes.status, 201);
    const token = shareRes.json.token;

    const anonResolve = await requestJson(baseUrl, 'POST', `/api/v3/share/${token}/resolve`, {
      actor: null,
      body: {},
    });
    assert.equal(anonResolve.status, 200);
    assert.ok(anonResolve.json.space);
    assert.ok(anonResolve.json.shareLink);
    assert.equal(anonResolve.json.space.space.id, 'spc_grocery_01');
    // Private card crd_profit stays redacted on public share resolve
    assert.ok(!anonResolve.json.space.document.cards.some((c) => c.id === 'crd_profit'));

    // New user usr_bob joins via share token -> added as member
    const joinRes = await requestJson(baseUrl, 'POST', `/api/v3/share/${token}/join`, {
      actor: 'usr_bob',
      body: {},
    });
    assert.equal(joinRes.status, 200);
    assert.equal(joinRes.json.space.role, 'member');
    assert.ok(joinRes.json.members.some((m) => m.userId === 'usr_bob'));

    // Owner removes Alice
    const delMember = await requestJson(
      baseUrl,
      'DELETE',
      '/api/v3/spaces/spc_grocery_01/members/usr_alice',
      { actor: 'usr_john' }
    );
    assert.equal(delMember.status, 200);
    assert.ok(!delMember.json.members.some((m) => m.userId === 'usr_alice'));
  });

  it('16. exposes 13 real connector adapters, QuickJS Code Mode proposeWrite approvals, and Nebula Cases 5/6/12', async () => {
    // Real 13-adapter catalog
    const connRes = await requestJson(baseUrl, 'GET', '/api/v3/connectors', { actor: 'usr_john' });
    assert.equal(connRes.status, 200);
    assert.equal(connRes.json.connectors.length, 13);
    assert.ok(connRes.json.connectors.some((c) => c.id === 'google'));

    // QuickJS Code Mode analyst with proposeWrite stages awaiting_approval task
    const codeRun = await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/codemode/run', {
      actor: 'usr_john',
      body: { prompt: 'Analyze inventory and propose write to reorder Sugar' },
    });
    assert.equal(codeRun.status, 200);

    let stagedTask = null;
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 40));
      const tasksRes = await requestJson(baseUrl, 'GET', '/api/v3/spaces/spc_grocery_01/tasks', {
        actor: 'usr_john',
      });
      stagedTask = (tasksRes.json.tasks || []).find((t) => t.status === 'awaiting_approval');
      if (stagedTask) break;
    }
    assert.ok(stagedTask, 'Code Mode proposeWrite must stage an awaiting_approval task');

    // Create thread for Nebula Cases 5, 6, 12
    const threadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_john',
      body: { spaceId: 'spc_grocery_01', title: 'Parity Checks' },
    });
    assert.equal(threadRes.status, 201);
    const threadId = threadRes.json.thread.id;

    // Create a manual Living Doc card first so spc_grocery_01 has a doc for Case 5
    await requestJson(baseUrl, 'POST', '/api/v3/spaces/spc_grocery_01/cards', {
      actor: 'usr_john',
      body: { kind: 'doc', title: 'Supplier Notes' },
    });

    // Case 5: Living Doc co-edit via Nebula
    const case5Res = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId,
        activeSpaceId: 'spc_grocery_01',
        message: 'Add to my notes: Check organic rice quote tomorrow',
      },
    });
    assert.equal(case5Res.status, 201);
    assert.match(case5Res.json.reply, /notes|doc|updated|added/i);

    // Case 6: Direct Chat Record Logging (staff usr_ravi logging record)
    const case6Res = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_ravi',
      body: {
        threadId,
        activeSpaceId: 'spc_grocery_01',
        message: 'add Basmati Rice 25',
      },
    });
    // usr_ravi has member permissions on crd_stock -> own thread needed
    const raviThreadRes = await requestJson(baseUrl, 'POST', '/api/v3/nebula/threads', {
      actor: 'usr_ravi',
      body: { spaceId: 'spc_grocery_01', title: 'Staff Log' },
    });
    assert.equal(case6Res.status, 403);
    const raviCase6 = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_ravi',
      body: {
        threadId: raviThreadRes.json.thread.id,
        activeSpaceId: 'spc_grocery_01',
        message: 'add Basmati Rice 25',
      },
    });
    assert.equal(raviCase6.status, 201);
    assert.match(raviCase6.json.reply, /Saved|Staged/i);

    // Case 12: Inline Share Link creation
    const case12Res = await requestJson(baseUrl, 'POST', '/api/v3/nebula/turn', {
      actor: 'usr_john',
      body: {
        threadId,
        activeSpaceId: 'spc_grocery_01',
        message: 'Create a share link for this space',
      },
    });
    assert.equal(case12Res.status, 201);
    assert.match(case12Res.json.reply, /\/s\//);
  });
});
