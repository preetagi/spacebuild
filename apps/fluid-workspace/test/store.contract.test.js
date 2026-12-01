import test from 'node:test';
import assert from 'node:assert/strict';
import { createV3SpaceStore, V3StoreError } from '../modules/v3/store.js';
import { createV3PostgresStore } from '../modules/v3/postgres-store.js';
import { actorToUuid } from '../modules/v3/store/shared.js';

/**
 * Stateful Mock-PG Harness implementing the exact SQL statements executed by
 * createV3PostgresStore so the shared contract suite verifies real SQL paths
 * without requiring an external Postgres daemon in offline CI.
 */
function createMockPgPool() {
  const db = {
    tenants: new Map(),
    spaces: new Map(),
    revisions: new Map(),
    members: new Map(), // key: `${space_id}:${user_id}`
    cardPerms: new Map(), // key: `${space_id}:${card_id}:${role}`
    entities: new Map(), // key: `${space_id}:${entity_id}`
    docs: new Map(),
    records: new Map(),
    deskState: new Map(), // key: `${user_id}:${space_id}`
    reactions: [],
    shareLinks: new Map(),
    tasks: new Map(),
    threads: new Map(),
    messages: [],
    jobs: new Map(),
    episodes: new Map(),
    edges: new Map(),
    pins: new Map(),
    polls: new Map(),
    pollVotes: [], // { poll_id, user_id, option_id, created_at }
    auditLogs: [],
  };

  let msgSeq = 1;

  async function query(rawSql, params = []) {
    const sql = rawSql.replace(/\s+/g, ' ').trim();

    if (sql === 'SELECT 1 AS ok') return { rows: [{ ok: 1 }] };

    // Tenants
    if (sql.startsWith('INSERT INTO public.tenants')) {
      const [id, name, owner] = params;
      if (!db.tenants.has(id)) db.tenants.set(id, { id, kind: 'personal', name, owner_user_id: owner });
      return { rows: [] };
    }

    // Spaces + Members
    if (sql.includes('FROM public.spaces s JOIN public.space_members m')) {
      const [spaceId, userUuid] = params;
      const s = db.spaces.get(spaceId);
      const m = db.members.get(`${spaceId}:${String(userUuid).toLowerCase()}`);
      if (!s || s.archived_at || !m) return { rows: [] };
      return { rows: [{ ...s, member_role: m.role }] };
    }
    if (sql.startsWith('SELECT id FROM public.spaces WHERE id = $1 AND archived_at IS NULL')) {
      const s = db.spaces.get(params[0]);
      return { rows: s && !s.archived_at ? [{ id: s.id }] : [] };
    }
    if (sql.startsWith('SELECT id FROM public.spaces WHERE id = $1')) {
      const s = db.spaces.get(params[0]);
      return { rows: s ? [{ id: s.id }] : [] };
    }
    if (sql.startsWith('SELECT * FROM public.spaces WHERE id = $1 AND archived_at IS NULL')) {
      const s = db.spaces.get(params[0]);
      return { rows: s && !s.archived_at ? [s] : [] };
    }
    if (sql.includes('FROM public.spaces s JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $1::uuid')) {
      const uid = String(params[0]).toLowerCase();
      const rows = [];
      for (const s of db.spaces.values()) {
        if (s.archived_at) continue;
        const m = db.members.get(`${s.id}:${uid}`);
        if (!m) continue;
        const pub = db.revisions.get(s.published_revision_id);
        const pending = [...db.tasks.values()].filter((t) => t.space_id === s.id && t.status === 'awaiting_approval').length;
        rows.push({ ...s, member_role: m.role, pub_doc: pub?.document_json || {}, pending_approvals: pending });
      }
      return { rows };
    }
    if (sql.startsWith('INSERT INTO public.spaces')) {
      const [id, tenantId, name, icon, theme, createdBy] = params;
      db.spaces.set(id, {
        id, tenant_id: tenantId, name, icon, theme, created_by: createdBy,
        published_revision_id: null, draft_revision_id: null, archived_at: null, updated_at: new Date(),
      });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET published_revision_id = $2, draft_revision_id = NULL')) {
      const [id, pubId, name, icon, theme] = params;
      const s = db.spaces.get(id);
      if (s) Object.assign(s, { published_revision_id: pubId, draft_revision_id: null, name, icon, theme, updated_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET published_revision_id = $2, name = $3')) {
      const [id, pubId, name, icon, theme] = params;
      const s = db.spaces.get(id);
      if (s) Object.assign(s, { published_revision_id: pubId, name, icon, theme, updated_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET published_revision_id = $2, updated_at = now()')) {
      const s = db.spaces.get(params[0]);
      if (s) { s.published_revision_id = params[1]; s.updated_at = new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET draft_revision_id = $2')) {
      const s = db.spaces.get(params[0]);
      if (s) { s.draft_revision_id = params[1]; s.updated_at = new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET draft_revision_id = NULL')) {
      const s = db.spaces.get(params[0]);
      if (s) { s.draft_revision_id = null; s.updated_at = new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET archived_at = now()')) {
      const s = db.spaces.get(params[0]);
      if (s) { s.archived_at = new Date(); s.updated_at = new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.spaces SET updated_at = now()')) {
      const s = db.spaces.get(params[0]);
      if (s) s.updated_at = new Date();
      return { rows: [] };
    }

    // Revisions
    if (sql.startsWith('SELECT * FROM public.space_revisions WHERE id = $1')) {
      const r = db.revisions.get(params[0]);
      return { rows: r ? [r] : [] };
    }
    if (sql.startsWith('SELECT COALESCE(MAX(revision_number), 1)::int AS max_num FROM public.space_revisions')) {
      const revs = [...db.revisions.values()].filter((r) => r.space_id === params[0]);
      const maxNum = revs.reduce((m, r) => Math.max(m, r.revision_number), 1);
      return { rows: [{ max_num: maxNum }] };
    }
    if (sql.startsWith('SELECT id, space_id, revision_number, status, created_by, created_at, published_at FROM public.space_revisions')) {
      const rows = [...db.revisions.values()].filter((r) => r.space_id === params[0]).sort((a, b) => b.revision_number - a.revision_number);
      return { rows };
    }
    if (sql.startsWith('INSERT INTO public.space_revisions')) {
      const isPublished = sql.includes("'published'");
      if (isPublished) {
        const [id, spaceId, revNum, docJson, createdBy] = params.length === 5 ? params : [params[0], params[1], 1, params[2], params[3]];
        const actualNum = params.length === 4 ? 1 : revNum;
        const actualDoc = params.length === 4 ? JSON.parse(params[2]) : JSON.parse(docJson);
        const actualBy = params.length === 4 ? params[3] : createdBy;
        db.revisions.set(id, { id, space_id: spaceId, revision_number: actualNum, status: 'published', document_json: actualDoc, created_by: actualBy, created_at: new Date(), published_at: new Date() });
      } else {
        const [id, spaceId, revNum, docJson, createdBy] = params;
        db.revisions.set(id, { id, space_id: spaceId, revision_number: revNum, status: 'draft', document_json: JSON.parse(docJson), created_by: createdBy, created_at: new Date(), published_at: null });
      }
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.space_revisions SET document_json = $2::jsonb')) {
      const r = db.revisions.get(params[0]);
      if (r) r.document_json = JSON.parse(params[1]);
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE public.space_revisions SET status = 'archived'")) {
      const r = db.revisions.get(params[0]);
      if (r && (!sql.includes("status = 'draft'") || r.status === 'draft')) r.status = 'archived';
      return { rows: [] };
    }
    if (sql.startsWith("UPDATE public.space_revisions SET status = 'published'")) {
      const r = db.revisions.get(params[0]);
      if (r) { r.status = 'published'; r.published_at = r.published_at || new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.space_revisions')) {
      const r = db.revisions.get(params[0]);
      if (r && r.status === 'draft') db.revisions.delete(params[0]);
      return { rows: [] };
    }

    // Space members
    if (sql.startsWith('INSERT INTO public.space_members')) {
      const [spaceId, rawUuid, role, invitedBy] = params.length === 2
        ? [params[0], params[1], 'owner', null]
        : [params[0], params[1], params[2], params[3]];
      const uid = String(rawUuid).toLowerCase();
      const key = `${spaceId}:${uid}`;
      const existing = db.members.get(key);
      if (!existing) {
        db.members.set(key, { space_id: spaceId, user_id: uid, role, invited_by: invitedBy, joined_at: new Date() });
      } else if (sql.includes('DO UPDATE SET role') && existing.role !== 'owner') {
        existing.role = role;
      }
      return { rows: [] };
    }
    if (sql.startsWith('SELECT user_id, role, joined_at FROM public.space_members')) {
      const rows = [...db.members.values()].filter((m) => m.space_id === params[0]);
      return { rows };
    }
    if (sql.startsWith('UPDATE public.space_members SET role = $3')) {
      const key = `${params[0]}:${String(params[1]).toLowerCase()}`;
      const m = db.members.get(key);
      if (m && m.role !== 'owner') m.role = params[2];
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.space_members')) {
      const key = `${params[0]}:${String(params[1]).toLowerCase()}`;
      const m = db.members.get(key);
      if (m && m.role !== 'owner') db.members.delete(key);
      return { rows: [] };
    }

    // Card permissions & entities
    if (sql.startsWith('INSERT INTO public.card_permissions')) {
      db.cardPerms.set(`${params[0]}:${params[1]}:${params[2]}`, params[3]);
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO public.space_entities')) {
      db.entities.set(`${params[0]}:${params[1]}`, { space_id: params[0], entity_id: params[1], slug: params[2], schema_json: JSON.parse(params[3]) });
      return { rows: [] };
    }

    // Docs
    if (sql.startsWith('INSERT INTO public.space_docs')) {
      const [id, tenantId, spaceId, title, docJson, md, updatedBy] = params;
      if (!db.docs.has(id) || !sql.includes('ON CONFLICT')) {
        const row = { id, tenant_id: tenantId, space_id: spaceId, card_id: null, title, doc_json: JSON.parse(docJson), markdown_cache: md, record_version: 1, updated_by: updatedBy, updated_at: new Date() };
        db.docs.set(id, row);
        return { rows: [row] };
      }
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM public.space_docs WHERE space_id = $1')) {
      return { rows: [...db.docs.values()].filter((d) => d.space_id === params[0]) };
    }
    if (sql.startsWith('SELECT * FROM public.space_docs WHERE id = $1 AND space_id = $2')) {
      const d = db.docs.get(params[0]);
      return { rows: d && d.space_id === params[1] ? [d] : [] };
    }
    if (sql.startsWith('UPDATE public.space_docs SET')) {
      const [id, spaceId, title, docJson, md, updatedBy] = params;
      const d = db.docs.get(id);
      if (d && d.space_id === spaceId) {
        Object.assign(d, { title, doc_json: JSON.parse(docJson), markdown_cache: md, record_version: d.record_version + 1, updated_by: updatedBy, updated_at: new Date() });
        return { rows: [d] };
      }
      return { rows: [] };
    }

    // Desk State
    if (sql.startsWith('SELECT open_card_ids, minimized_card_ids, active_view_map FROM public.user_desk_state')) {
      const d = db.deskState.get(`${String(params[0]).toLowerCase()}:${params[1]}`);
      return { rows: d ? [d] : [] };
    }
    if (sql.startsWith('INSERT INTO public.user_desk_state')) {
      const key = `${String(params[0]).toLowerCase()}:${params[1]}`;
      if (!db.deskState.has(key) || sql.includes('DO UPDATE')) {
        db.deskState.set(key, {
          open_card_ids: params[2],
          minimized_card_ids: params[3],
          active_view_map: typeof params[4] === 'string' ? JSON.parse(params[4]) : params[4],
        });
      }
      return { rows: [] };
    }

    // Records
    if (sql.startsWith('SELECT * FROM public.space_records WHERE space_id = $1 AND entity_id = $2 AND archived = false')) {
      return { rows: [...db.records.values()].filter((r) => r.space_id === params[0] && r.entity_id === params[1] && !r.archived) };
    }
    if (sql.startsWith('SELECT * FROM public.space_records WHERE space_id = $1 AND archived = false')) {
      return { rows: [...db.records.values()].filter((r) => r.space_id === params[0] && !r.archived) };
    }
    if (sql.startsWith('SELECT * FROM public.space_records WHERE id = $1 AND space_id = $2 AND entity_id = $3 AND archived = false')) {
      const r = db.records.get(params[0]);
      return { rows: r && r.space_id === params[1] && r.entity_id === params[2] && !r.archived ? [r] : [] };
    }
    if (sql.startsWith('INSERT INTO public.space_records')) {
      const [id, tenantId, spaceId, entityId, valuesJson, createdBy] = params;
      const updatedBy = params.length === 7 ? params[6] : createdBy;
      const row = {
        id, tenant_id: tenantId, space_id: spaceId, entity_id: entityId, values_json: JSON.parse(valuesJson),
        retained_values: {}, record_version: 1, archived: false, created_by: createdBy, updated_by: updatedBy, updated_at: new Date(),
      };
      db.records.set(id, row);
      return { rows: [row] };
    }
    if (sql.startsWith('UPDATE public.space_records SET values_json = $2::jsonb')) {
      const r = db.records.get(params[0]);
      if (r) Object.assign(r, { values_json: JSON.parse(params[1]), record_version: r.record_version + 1, updated_by: params[2], updated_at: new Date() });
      return { rows: r ? [r] : [] };
    }
    if (sql.startsWith('UPDATE public.space_records SET archived = true')) {
      const r = db.records.get(params[0]);
      if (r && r.space_id === params[1] && r.entity_id === params[2] && !r.archived) {
        r.archived = true;
        r.updated_by = params[3];
        r.updated_at = new Date();
        return { rows: [{ id: r.id }] };
      }
      return { rows: [] };
    }

    // Reactions
    if (sql.startsWith('INSERT INTO public.card_reactions')) {
      db.reactions.push({ id: params[0], space_id: params[1], card_id: params[2], record_id: params[3], user_id: params[4], emoji: params[5], created_at: new Date() });
      return { rows: [] };
    }
    if (sql.includes('FROM public.card_reactions WHERE space_id = $1')) {
      const cardId = params[1] || '';
      return { rows: db.reactions.filter((r) => r.space_id === params[0] && (!cardId || r.card_id === cardId)) };
    }

    // Share Links
    if (sql.startsWith('SELECT id, space_id, card_id, access, remixable')) {
      return { rows: [...db.shareLinks.values()].filter((l) => l.space_id === params[0] && !l.revoked_at) };
    }
    if (sql.startsWith('INSERT INTO public.share_links')) {
      const [id, spaceId, cardId, tokenHash, access, remixable, requiresAuth, expiresAt, createdBy] = params;
      db.shareLinks.set(id, { id, space_id: spaceId, card_id: cardId, token_hash: tokenHash, access, remixable, requires_auth: requiresAuth, expires_at: expiresAt, revoked_at: null, use_count: 0, created_by: createdBy, created_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.share_links SET revoked_at = now()')) {
      const l = db.shareLinks.get(params[0]);
      if (l && l.space_id === params[1]) l.revoked_at = new Date().toISOString();
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM public.share_links WHERE token_hash = $1')) {
      return { rows: [...db.shareLinks.values()].filter((l) => l.token_hash === params[0]) };
    }
    if (sql.startsWith('UPDATE public.share_links SET use_count = use_count + 1')) {
      const l = db.shareLinks.get(params[0]);
      if (l) l.use_count += 1;
      return { rows: [] };
    }

    // Tasks
    if (sql.startsWith('INSERT INTO public.tasks')) {
      if (sql.includes("'mcp_write'")) {
        const [id, tenantId, spaceId, payloadJson, requestedBy] = params;
        db.tasks.set(id, { id, tenant_id: tenantId, space_id: spaceId, kind: 'mcp_write', status: 'awaiting_approval', rule_id: null, approver_role: 'owner', payload_json: JSON.parse(payloadJson), requested_by: requestedBy, created_at: new Date() });
      } else {
        const [id, tenantId, spaceId, ruleId, approverRole, payloadJson] = params;
        const requestedBy = params[params.length - 1];
        db.tasks.set(id, { id, tenant_id: tenantId, space_id: spaceId, kind: 'approval', status: 'awaiting_approval', rule_id: ruleId, approver_role: approverRole, payload_json: JSON.parse(payloadJson), requested_by: requestedBy, created_at: new Date() });
      }
      return { rows: [] };
    }
    if (sql.includes('FROM public.tasks t JOIN public.spaces s')) {
      const uid = String(params[0]).toLowerCase();
      const rows = [];
      for (const t of db.tasks.values()) {
        if (t.status !== 'awaiting_approval') continue;
        const s = db.spaces.get(t.space_id);
        const m = db.members.get(`${t.space_id}:${uid}`);
        if (s && !s.archived_at && m?.role === 'owner') rows.push({ ...t, space_name: s.name });
      }
      return { rows };
    }
    if (sql.startsWith('SELECT * FROM public.tasks WHERE space_id = $1')) {
      return { rows: [...db.tasks.values()].filter((t) => t.space_id === params[0]) };
    }
    if (sql.startsWith('SELECT * FROM public.tasks WHERE id = $1')) {
      const t = db.tasks.get(params[0]);
      return { rows: t ? [t] : [] };
    }
    if (sql.startsWith('UPDATE public.tasks SET status =')) {
      const status = sql.includes("'completed'") ? 'completed' : 'rejected';
      const t = db.tasks.get(params[0]);
      if (t) Object.assign(t, { status, decided_by: params[1], decided_at: new Date(), decision_note: params[2], receipt_json: JSON.parse(params[3]) });
      return { rows: [] };
    }

    // Nebula Threads & Messages
    if (sql.startsWith('SELECT id, owner_user_id, scope, space_id, title, updated_at FROM public.nebula_threads')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.threads.values()].filter((t) => String(t.owner_user_id).toLowerCase() === uid && (!params[1] || t.space_id === params[1])) };
    }
    if (sql.startsWith('INSERT INTO public.nebula_threads')) {
      const [id, tenantId, ownerUuid, scope, spaceId, title] = params;
      db.threads.set(id, { id, tenant_id: tenantId, owner_user_id: ownerUuid, scope, space_id: spaceId, title, updated_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM public.nebula_threads WHERE id = $1')) {
      const t = db.threads.get(params[0]);
      return { rows: t ? [t] : [] };
    }
    if (sql.startsWith('SELECT id FROM public.nebula_threads WHERE id = $1')) {
      const t = db.threads.get(params[0]);
      return { rows: t ? [{ id: t.id }] : [] };
    }
    if (sql.startsWith('UPDATE public.nebula_threads SET updated_at = now()')) {
      const t = db.threads.get(params[0]);
      if (t) t.updated_at = new Date();
      return { rows: [] };
    }
    if (sql.includes('FROM public.nebula_messages WHERE thread_id = $1 AND client_id = $2')) {
      return { rows: db.messages.filter((m) => m.thread_id === params[0] && m.client_id === params[1]) };
    }
    if (sql.includes('FROM public.nebula_messages WHERE thread_id = $1 ORDER BY sequence ASC')) {
      return { rows: db.messages.filter((m) => m.thread_id === params[0]).sort((a, b) => a.sequence - b.sequence) };
    }
    if (sql.startsWith('SELECT id FROM public.nebula_messages WHERE id = $1 AND thread_id = $2')) {
      const m = db.messages.find((x) => x.id === params[0] && x.thread_id === params[1]);
      return { rows: m ? [{ id: m.id }] : [] };
    }
    if (sql.startsWith('SELECT * FROM public.nebula_messages WHERE id = $1 AND thread_id = $2')) {
      const m = db.messages.find((x) => x.id === params[0] && x.thread_id === params[1]);
      return { rows: m ? [m] : [] };
    }
    if (sql.startsWith('INSERT INTO public.nebula_messages')) {
      const [id, threadId, role, authorUuid, activeSpaceId, openCardIds, content, blocksJson, turnId, status, revision, clientId, parentId] = params;
      if (clientId && db.messages.some((m) => m.thread_id === threadId && m.client_id === clientId)) {
        const err = new Error('duplicate key');
        err.code = '23505';
        throw err;
      }
      const row = {
        id, thread_id: threadId, sequence: msgSeq++, role, author_user_id: authorUuid,
        active_space_id: activeSpaceId, open_card_ids: openCardIds, content,
        blocks_json: JSON.parse(blocksJson), turn_id: turnId, status, revision,
        client_id: clientId, parent_message_id: parentId, created_at: new Date(),
      };
      db.messages.push(row);
      return { rows: [row] };
    }
    if (sql.startsWith('UPDATE public.nebula_messages SET blocks_json')) {
      const [id, threadId, blocksJson, content, status, turnId, revision] = params;
      const m = db.messages.find((x) => x.id === id && x.thread_id === threadId);
      if (m) Object.assign(m, { blocks_json: JSON.parse(blocksJson), content, status, turn_id: turnId, revision });
      return { rows: m ? [m] : [] };
    }

    // Sub-Agent Jobs
    if (sql.startsWith('INSERT INTO public.v3_subagent_jobs')) {
      const [id, tenantId, userId, spaceId, kind, stage, icon, title, payloadJson, ctxJson, dep, thr, msg, lease] = params;
      const row = {
        id, tenant_id: tenantId, user_id: userId, space_id: spaceId, kind, status: 'running', progress_stage: stage,
        agent_icon: icon, title, payload_json: JSON.parse(payloadJson), context_snapshot: JSON.parse(ctxJson),
        depends_on_task_id: dep, thread_id: thr, message_id: msg, lease_expires_at: lease,
        result_json: null, receipt_json: null, error_text: null, created_at: new Date(), updated_at: new Date(),
      };
      db.jobs.set(id, row);
      return { rows: [row] };
    }
    if (sql.startsWith('SELECT * FROM public.v3_subagent_jobs WHERE id = $1 AND user_id = $2::uuid')) {
      const j = db.jobs.get(params[0]);
      return { rows: j && String(j.user_id).toLowerCase() === String(params[1]).toLowerCase() ? [j] : [] };
    }
    if (sql.startsWith('UPDATE public.v3_subagent_jobs SET')) {
      const [id, status, stage, spaceId, resJson, recJson, err, thr, msg] = params;
      const j = db.jobs.get(id);
      if (j) Object.assign(j, { status, progress_stage: stage, space_id: spaceId, result_json: resJson ? JSON.parse(resJson) : null, receipt_json: recJson ? JSON.parse(recJson) : null, error_text: err, thread_id: thr, message_id: msg, updated_at: new Date() });
      return { rows: j ? [j] : [] };
    }
    if (sql.includes('FROM public.v3_subagent_jobs WHERE user_id = $1::uuid')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.jobs.values()].filter((j) => String(j.user_id).toLowerCase() === uid && (!params[1] || j.space_id === params[1]) && ['pending', 'running', 'completed', 'failed'].includes(j.status)) };
    }

    // Home Pins
    if (sql.includes('FROM public.home_pins p JOIN public.spaces s')) {
      const uid = String(params[0]).toLowerCase();
      const rows = [];
      for (const p of db.pins.values()) {
        if (String(p.user_id).toLowerCase() !== uid) continue;
        const s = db.spaces.get(p.space_id);
        const m = db.members.get(`${p.space_id}:${uid}`);
        if (!s || s.archived_at || !m) continue;
        const pub = db.revisions.get(s.published_revision_id);
        rows.push({ ...p, space_name: s.name, member_role: m.role, pub_doc: pub?.document_json || {} });
      }
      return { rows: rows.sort((a, b) => a.position - b.position) };
    }
    if (sql.startsWith('SELECT * FROM public.home_pins WHERE user_id = $1::uuid AND space_id = $2 AND card_id = $3')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.pins.values()].filter((p) => String(p.user_id).toLowerCase() === uid && p.space_id === params[1] && p.card_id === params[2]) };
    }
    if (sql.startsWith('SELECT COUNT(*)::int AS cnt FROM public.home_pins')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [{ cnt: [...db.pins.values()].filter((p) => String(p.user_id).toLowerCase() === uid).length }] };
    }
    if (sql.startsWith('SELECT id FROM public.home_pins WHERE user_id = $1::uuid')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.pins.values()].filter((p) => String(p.user_id).toLowerCase() === uid).sort((a, b) => a.position - b.position) };
    }
    if (sql.startsWith('INSERT INTO public.home_pins')) {
      const [id, tenantId, userId, spaceId, cardId, position] = params;
      db.pins.set(id, { id, tenant_id: tenantId, user_id: String(userId).toLowerCase(), space_id: spaceId, card_id: cardId, position, created_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('UPDATE public.home_pins SET position = $2')) {
      const p = db.pins.get(params[0]);
      if (p) p.position = params[1];
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.home_pins WHERE id = $1 AND user_id = $2::uuid')) {
      const p = db.pins.get(params[0]);
      if (p && String(p.user_id).toLowerCase() === String(params[1]).toLowerCase()) {
        db.pins.delete(params[0]);
        return { rows: [{ id: params[0] }] };
      }
      return { rows: [] };
    }

    // Polls
    if (sql.startsWith('INSERT INTO public.space_polls')) {
      const [id, tenantId, spaceId, cardId, threadId, question, optionsJson, allowMultiple, anonymous, createdBy] = params;
      const row = {
        id, tenant_id: tenantId, space_id: spaceId, card_id: cardId, thread_id: threadId,
        question, options_json: JSON.parse(optionsJson), allow_multiple: allowMultiple,
        anonymous, status: 'open', created_by: createdBy, created_at: new Date(), closed_at: null,
      };
      db.polls.set(id, row);
      return { rows: [row] };
    }
    if (sql.startsWith('SELECT * FROM public.space_polls WHERE space_id = $1')) {
      return { rows: [...db.polls.values()].filter((p) => p.space_id === params[0] && (!params[1] || p.card_id === params[1]) && (!params[2] || p.thread_id === params[2])) };
    }
    if (sql.startsWith('SELECT * FROM public.space_polls WHERE id = $1 AND space_id = $2')) {
      const p = db.polls.get(params[0]);
      return { rows: p && p.space_id === params[1] ? [p] : [] };
    }
    if (sql.startsWith("UPDATE public.space_polls SET status = 'closed'")) {
      const p = db.polls.get(params[0]);
      if (p) { p.status = 'closed'; p.closed_at = new Date(); }
      return { rows: [] };
    }
    if (sql.startsWith('SELECT poll_id, user_id, option_id FROM public.space_poll_votes WHERE poll_id = ANY')) {
      const set = new Set(params[0]);
      return { rows: db.pollVotes.filter((v) => set.has(v.poll_id)) };
    }
    if (sql.startsWith('SELECT poll_id, user_id, option_id FROM public.space_poll_votes WHERE poll_id = $1')) {
      return { rows: db.pollVotes.filter((v) => v.poll_id === params[0]) };
    }
    if (sql.startsWith('SELECT option_id FROM public.space_poll_votes WHERE poll_id = $1 AND user_id = $2::uuid')) {
      const uid = String(params[1]).toLowerCase();
      return { rows: db.pollVotes.filter((v) => v.poll_id === params[0] && v.user_id === uid) };
    }
    if (sql.startsWith('DELETE FROM public.space_poll_votes WHERE poll_id = $1 AND user_id = $2::uuid')) {
      const uid = String(params[1]).toLowerCase();
      db.pollVotes = db.pollVotes.filter((v) => !(v.poll_id === params[0] && v.user_id === uid));
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO public.space_poll_votes')) {
      const [pollId, userUuid, optionId] = params;
      const uid = String(userUuid).toLowerCase();
      if (!db.pollVotes.some((v) => v.poll_id === pollId && v.user_id === uid && v.option_id === optionId)) {
        db.pollVotes.push({ poll_id: pollId, user_id: uid, option_id: optionId, created_at: new Date() });
      }
      return { rows: [] };
    }

    // Memory Episodes & Edges
    if (sql.startsWith('UPDATE public.memory_episodes SET valid_to = now(), superseded_by_id = $2')) {
      const [prevId, nextId, userUuid] = params;
      const ep = db.episodes.get(prevId);
      if (ep && String(ep.user_id).toLowerCase() === String(userUuid).toLowerCase() && !ep.valid_to) {
        ep.valid_to = new Date().toISOString();
        ep.superseded_by_id = nextId;
      }
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO public.memory_episodes')) {
      const [id, tenantId, spaceId, userUuid, kind, content] = params;
      db.episodes.set(id, {
        id, tenant_id: tenantId, space_id: spaceId, user_id: String(userUuid).toLowerCase(),
        kind, content, valid_from: new Date().toISOString(), valid_to: null, superseded_by_id: null, created_at: new Date(),
      });
      return { rows: [] };
    }
    if (sql.startsWith('INSERT INTO public.memory_edges')) {
      const [id, tenantId, userUuid, subject, relation, object, episodeId] = params;
      db.edges.set(id, {
        id, tenant_id: tenantId, user_id: String(userUuid).toLowerCase(),
        subject, relation, object, episode_id: episodeId, valid_from: new Date().toISOString(), valid_to: null,
      });
      return { rows: [] };
    }
    if (sql.includes('FROM public.memory_episodes WHERE user_id = $1::uuid')) {
      const [userUuid, q, includeSuperseded, spaceId, limit] = params;
      const uid = String(userUuid).toLowerCase();
      const ql = String(q || '').toLowerCase();
      const rows = [...db.episodes.values()]
        .filter((e) => e.user_id === uid && (includeSuperseded || !e.valid_to) && (!spaceId || e.space_id === spaceId) && (!ql || e.content.toLowerCase().includes(ql)))
        .slice(0, limit || 8);
      return { rows };
    }
    if (sql.startsWith('SELECT id, space_id, kind, content, valid_from, created_at FROM public.memory_episodes')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.episodes.values()].filter((e) => e.user_id === uid && !e.valid_to) };
    }
    if (sql.startsWith('SELECT id, subject, relation, object, episode_id, valid_from FROM public.memory_edges')) {
      const uid = String(params[0]).toLowerCase();
      return { rows: [...db.edges.values()].filter((e) => e.user_id === uid && !e.valid_to) };
    }
    if (sql.startsWith('DELETE FROM public.memory_edges WHERE (id = $1 OR episode_id = $1)')) {
      const [targetId, userUuid] = params;
      const uid = String(userUuid).toLowerCase();
      for (const [k, e] of db.edges.entries()) {
        if (e.user_id === uid && (e.id === targetId || e.episode_id === targetId)) db.edges.delete(k);
      }
      return { rows: [] };
    }
    if (sql.startsWith('DELETE FROM public.memory_episodes WHERE id = $1 AND user_id = $2::uuid')) {
      const [targetId, userUuid] = params;
      const ep = db.episodes.get(targetId);
      if (ep && ep.user_id === String(userUuid).toLowerCase()) db.episodes.delete(targetId);
      return { rows: [] };
    }

    // Audit Logs
    if (sql.startsWith('INSERT INTO public.audit_logs')) {
      db.auditLogs.push({ id: params[0], tenant_id: params[1], space_id: params[2], actor_user_id: params[3], action: params[4], target_type: params[5], target_id: params[6], metadata_json: JSON.parse(params[7] || '{}'), created_at: new Date() });
      return { rows: [] };
    }
    if (sql.startsWith('SELECT * FROM public.audit_logs WHERE space_id = $1')) {
      return { rows: db.auditLogs.filter((a) => a.space_id === params[0]) };
    }

    throw new Error(`Unhandled mock-pg SQL: ${sql}`);
  }

  async function connect() {
    let txActive = false;
    let localSub = null;
    return {
      async query(rawSql, params = []) {
        const sql = rawSql.replace(/\s+/g, ' ').trim();
        if (sql === 'BEGIN') { txActive = true; return { rows: [] }; }
        if (sql === 'COMMIT' || sql === 'ROLLBACK') { txActive = false; localSub = null; return { rows: [] }; }
        if (sql.startsWith("SET LOCAL request.jwt.claim.sub = ")) {
          if (!txActive) throw new Error('SET LOCAL requires active transaction');
          localSub = sql.match(/SET LOCAL request\.jwt\.claim\.sub = '([^']+)'/)?.[1] || params[0] || null;
          return { rows: [] };
        }
        if (sql === "SELECT current_setting('request.jwt.claim.sub', true) AS sub") {
          return { rows: [{ sub: txActive ? localSub : null }] };
        }
        return query(rawSql, params);
      },
      release() { txActive = false; localSub = null; },
    };
  }

  return { query, connect, _db: db };
}

function registerStoreContractSuite(label, makeStore) {
  test(`${label} — Dual-Store Contract Suite`, async (t) => {
    const owner = { id: 'usr_owner_1', name: 'Owner' };
    const editor = { id: 'usr_editor_1', name: 'Editor' };
    const member = { id: 'usr_member_1', name: 'Member' };
    const viewer = { id: 'usr_viewer_1', name: 'Viewer' };

    let store;
    let spaceId;

    await t.test('1. Space CRUD, Member Roles & Card/Entity ACL isolation', async () => {
      store = makeStore();
      const created = await store.createSpace(owner, {
        name: 'Contract Space',
        entities: {
          ent_tasks: {
            slug: 'tasks',
            label: 'Tasks',
            fields: {
              fld_title: { slug: 'title', type: 'string', label: 'Title', required: true },
              fld_cost: { slug: 'cost', type: 'number', label: 'Cost', minimum: 0 },
            },
          },
          ent_secret: {
            slug: 'secret',
            label: 'Secret',
            fields: { fld_note: { slug: 'note', type: 'string', label: 'Note', required: true } },
          },
          ent_nested: {
            slug: 'nested_items',
            label: 'Nested Items',
            fields: { fld_label: { slug: 'label', type: 'string', label: 'Label', required: true } },
          },
        },
        queries: {
          qry_task_count: { entityId: 'ent_tasks', aggregate: 'count' },
        },
        approvalRules: [
          {
            id: 'rule_big_cost',
            entityId: 'ent_tasks',
            trigger: ['create'],
            predicate: { op: 'gt', fieldId: 'fld_cost', value: 100 },
            approverRole: 'owner',
            naturalLanguage: 'Ask owner when cost > 100',
          },
        ],
        cards: [
          {
            id: 'crd_public',
            title: 'Public Tracker',
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            defaultViewId: 'vw_main',
            views: [{ id: 'vw_main', label: 'Main', entityId: 'ent_tasks', blocks: [] }],
          },
          {
            id: 'crd_private',
            title: 'Owner Vault',
            permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
            defaultViewId: 'vw_vault',
            views: [{ id: 'vw_vault', label: 'Vault', entityId: 'ent_secret', blocks: [] }],
          },
          {
            id: 'crd_nested',
            title: 'Nested Layout Card',
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'none' },
            defaultViewId: 'vw_nested',
            views: [{
              id: 'vw_nested',
              label: 'Nested',
              blocks: [{
                id: 'blk_cols',
                type: 'columns',
                children: [{
                  id: 'blk_stack',
                  type: 'stack',
                  children: [{ id: 'blk_tbl', type: 'table', props: { entityId: 'ent_nested' } }],
                }],
              }],
            }],
          },
        ],
      });
      spaceId = created.spaceId;
      assert.ok(spaceId);
      assert.equal(created.cards.length, 3);

      await store.addMember(owner, spaceId, { userId: editor.id, name: editor.name, role: 'editor' });
      await store.addMember(owner, spaceId, { userId: member.id, name: member.name, role: 'member' });
      await store.addMember(owner, spaceId, { userId: viewer.id, name: viewer.name, role: 'viewer' });

      const memberSpace = await store.getSpace(member, spaceId);
      assert.equal(memberSpace.cards.length, 2);
      assert.ok(memberSpace.entities.ent_nested, 'Nested columns -> stack -> table entity must be exposed to member');
      assert.equal(memberSpace.entities.ent_secret, undefined);

      const viewerSpace = await store.getSpace(viewer, spaceId);
      assert.equal(viewerSpace.cards.length, 1);
      assert.equal(viewerSpace.entities.ent_nested, undefined);
      await assert.rejects(
        async () => await store.listRecords(viewer, spaceId, 'ent_nested'),
        (err) => err instanceof V3StoreError && err.status === 403
      );

      await assert.rejects(
        async () => await store.createRecord(viewer, spaceId, 'ent_tasks', { fld_title: 'Blocked', fld_cost: 5 }),
        (err) => err instanceof V3StoreError && err.status === 403
      );
      await assert.rejects(
        async () => await store.listRecords(member, spaceId, 'ent_secret'),
        (err) => err instanceof V3StoreError && err.status === 403
      );
    });

    await t.test('2. Records CRUD, Optimistic Locking (409), Query & CSV Formula Escaping', async () => {
      const saved = await store.createRecord(member, spaceId, 'ent_tasks', { fld_title: '=SUM(A1)', fld_cost: 20 });
      assert.equal(saved.status, 'saved');
      const recId = saved.record.id;
      assert.equal(saved.record.record_version, 1);

      const updated = await store.updateRecord(member, spaceId, 'ent_tasks', recId, { fld_cost: 25 }, { expectedVersion: 1 });
      assert.equal(updated.record.record_version, 2);
      assert.equal(updated.record.values.fld_cost, 25);

      await assert.rejects(
        async () => await store.updateRecord(member, spaceId, 'ent_tasks', recId, { fld_cost: 30 }, { expectedVersion: 1 }),
        (err) => err instanceof V3StoreError && err.status === 409 && err.code === 'VERSION_CONFLICT'
      );

      const qRes = await store.runQuery(viewer, spaceId, 'qry_task_count');
      assert.equal(qRes.value, 1);

      const csvRes = await store.exportEntityCsv(viewer, spaceId, 'ent_tasks');
      const [csvHeader, csvRow] = csvRes.csv.split('\n');
      assert.equal(csvHeader, 'id,Title,Cost,record_version,updated_by,updated_at');
      assert.ok(csvRow.startsWith(`${recId},`), 'CSV row must include record ID');
      assert.ok(csvRow.includes("'=SUM(A1)"), 'CSV must escape leading = formula');
      assert.ok(csvRow.includes(',2,'), 'CSV row must include record_version');

      const archived = await store.deleteRecord(member, spaceId, 'ent_tasks', recId);
      assert.equal(archived.status, 'archived');
      const after = await store.listRecords(member, spaceId, 'ent_tasks');
      assert.equal(after.length, 0);
    });

    await t.test('3. Drafts, Publish & Rollback preserve published state for non-shapers', async () => {
      const draft = await store.saveDraft(editor, spaceId, { name: 'Contract Space (Draft)' });
      assert.equal(draft.status, 'draft');
      const memberView = await store.getSpace(member, spaceId);
      assert.equal(memberView.name, 'Contract Space');

      const published = await store.publishDraft(owner, spaceId);
      assert.equal(published.name, 'Contract Space (Draft)');

      const revs = await store.listRevisions(owner, spaceId);
      const rev1 = revs.find((r) => r.revisionNumber === 1);
      assert.ok(rev1);

      const rolled = await store.rollbackSpace(owner, spaceId, rev1.id);
      assert.equal(rolled.name, 'Contract Space');
    });

    await t.test('4. Living Docs CRUD & Optimistic Concurrency (409)', async () => {
      const manual = await store.createManualCard(owner, spaceId, { kind: 'doc', title: 'Runbook' });
      const docId = manual.card.docId;
      assert.ok(docId);

      const initial = await store.getDoc(owner, spaceId, docId);
      assert.equal(initial.recordVersion, 1);

      const saved = await store.saveDoc(owner, spaceId, docId, {
        title: 'Runbook v2',
        markdown: '# Runbook v2',
        expectedVersion: 1,
      });
      assert.equal(saved.recordVersion, 2);

      await assert.rejects(
        async () => await store.saveDoc(owner, spaceId, docId, { markdown: 'stale', expectedVersion: 1 }),
        (err) => err instanceof V3StoreError && err.status === 409 && err.code === 'VERSION_CONFLICT'
      );
      await assert.rejects(
        async () => await store.saveDoc(member, spaceId, docId, { markdown: 'unauthorized' }),
        (err) => err instanceof V3StoreError && err.status === 403
      );
    });

    await t.test('5. Nebula Threads Privacy (403) & Idempotent clientId Messages', async () => {
      const thr = await store.createThread(owner, { scope: 'personal', spaceId, title: 'Private Thread' });
      await assert.rejects(
        async () => await store.getThreadMessages(member, thr.id),
        (err) => err instanceof V3StoreError && err.status === 403
      );

      const t1 = await store.appendTurn(owner, thr.id, { content: 'Hello', clientId: 'cid-123' });
      const t2 = await store.appendTurn(owner, thr.id, { content: 'Hello', clientId: 'cid-123' });
      assert.equal(t2.deduplicated, true);
      assert.equal(t2.message.id, t1.message.id);

      const updated = await store.updateMessageBlocks(owner, thr.id, t1.message.id, {
        blocks: [{ type: 'text', text: 'Updated' }],
        status: 'completed',
      });
      assert.equal(updated.revision, 2);
    });

    await t.test('6. Sub-Agent Jobs & Approval Workflow', async () => {
      const job = await store.createSubAgentJob(owner, { spaceId, kind: 'builder_subagent', payload: { prompt: 'Test' } });
      const active = await store.listActiveJobs(owner, { spaceId });
      assert.ok(active.some((j) => j.id === job.id));
      const cancelled = await store.cancelTask(owner, job.id, { note: 'abort' });
      assert.equal(cancelled.task.status, 'cancelled');

      const pending = await store.createRecord(member, spaceId, 'ent_tasks', { fld_title: 'Expensive', fld_cost: 250 });
      assert.equal(pending.status, 'awaiting_approval');

      const inbox = await store.listNotifications(owner);
      assert.ok(inbox.some((n) => n.id === pending.task.id));

      await assert.rejects(
        async () => await store.decideTask(member, pending.task.id, { decision: 'approve' }),
        (err) => err instanceof V3StoreError && err.status === 403
      );
      const approved = await store.decideTask(owner, pending.task.id, { decision: 'approve' });
      assert.equal(approved.task.status, 'completed');
      assert.ok(approved.record.id);
    });

    await t.test('7. Polls CRUD, Anonymous Stripping & Closed 409 Guard', async () => {
      const poll = await store.createPoll(owner, spaceId, {
        question: 'Lunch?',
        options: ['Tacos', 'Sushi'],
        anonymous: true,
      });
      assert.equal(poll.status, 'open');

      const voted = await store.votePoll(member, spaceId, poll.id, { optionIds: ['opt_1'] });
      assert.equal(voted.totalVotes, 1);
      assert.equal(voted.options[0].voters, undefined, 'Anonymous poll must strip voter IDs');

      const retracted = await store.votePoll(member, spaceId, poll.id, { optionIds: ['opt_1'], toggle: true });
      assert.equal(retracted.totalVotes, 0);

      const closed = await store.closePoll(owner, spaceId, poll.id);
      assert.equal(closed.status, 'closed');

      await assert.rejects(
        () => store.votePoll(member, spaceId, poll.id, { optionIds: ['opt_2'] }),
        (err) => err instanceof V3StoreError && err.status === 409 && err.code === 'POLL_CLOSED'
      );
    });

    await t.test('8. Home Pins CRUD, Ordering & Per-User Isolation', async () => {
      const p1 = await store.addHomePin(owner, { spaceId, cardId: 'crd_public' });
      const p2 = await store.addHomePin(owner, { spaceId, cardId: 'crd_private' });
      assert.equal(p2.pins.length, 2);

      const memberPins = await store.listHomePins(member);
      assert.equal(memberPins.length, 0);

      await assert.rejects(
        () => store.addHomePin(member, { spaceId, cardId: 'crd_private' }),
        (err) => err instanceof V3StoreError && err.status === 403
      );

      const reordered = await store.reorderHomePins(owner, [p2.pin.id, p1.pin.id]);
      assert.equal(reordered[0].cardId, 'crd_private');

      const removed = await store.removeHomePin(owner, p1.pin.id);
      assert.equal(removed.pins.length, 1);
    });

    await t.test('9. Share Links (Hash-Only, Resolve, Remix & Revoke)', async () => {
      const createdLink = await store.createShareLink(owner, spaceId, { access: 'view', remixable: true });
      assert.ok(createdLink.token);
      const listed = await store.listShareLinks(owner, spaceId);
      assert.equal(listed.length, 1);
      assert.equal(listed[0].token, undefined);

      const resolved = await store.resolveShareToken(createdLink.token);
      assert.equal(resolved.cards.some((c) => c.id === 'crd_private'), false);

      const remixed = await store.remixFromShareToken(viewer, createdLink.token, { name: 'Viewer Remix' });
      assert.equal(remixed.name, 'Viewer Remix');
      assert.equal(remixed.cards.some((c) => c.id === 'crd_private'), false);

      await store.revokeShareLink(owner, spaceId, createdLink.link.id);
      await assert.rejects(
        async () => await store.resolveShareToken(createdLink.token),
        (err) => err instanceof V3StoreError && err.status === 403 && err.code === 'SHARE_LINK_REVOKED'
      );
    });

    await t.test('10. Temporal Memory Supersession & Hard-Forget Parity', async () => {
      const ep1 = await store.rememberEpisode(owner, { content: 'Likes green tea', kind: 'preference' });
      await store.addMemoryEdge(owner, { subject: 'owner', relation: 'prefers', object: 'green tea', episodeId: ep1.id });
      const ep2 = await store.rememberEpisode(owner, { content: 'Prefers espresso', kind: 'preference', supersedesId: ep1.id });
      await store.addMemoryEdge(owner, { subject: 'owner', relation: 'prefers', object: 'espresso', episodeId: ep2.id });

      const active = await store.searchMemory(owner, 'tea', { includeSuperseded: false });
      assert.equal(active.length, 0);
      const withSup = await store.searchMemory(owner, 'tea', { includeSuperseded: true });
      assert.equal(withSup.length, 1);

      await store.forgetMemoryPrinciple(owner, ep2.id);
      const afterForget = await store.searchMemory(owner, 'espresso', { includeSuperseded: true });
      assert.equal(afterForget.length, 0, 'forgetMemoryPrinciple must hard-delete episode');
      const principles = await store.listMemoryPrinciples(owner);
      assert.equal(principles.edges.some((e) => e.episodeId === ep2.id || e.episode_id === ep2.id), false, 'forgetMemoryPrinciple must delete linked edges');
    });

    await t.test('11. Archive Space & Cleanup', async () => {
      const archived = await store.archiveSpace(owner, spaceId);
      assert.equal(archived.spaceId, spaceId);
      await assert.rejects(
        async () => await store.getSpace(owner, spaceId),
        (err) => err instanceof V3StoreError && err.status === 404
      );
    });
  });
}

registerStoreContractSuite('In-Memory Store', () => createV3SpaceStore({ seedSamples: false }));
registerStoreContractSuite('Postgres Store (Mock-PG SQL Contract)', () =>
  createV3PostgresStore({ pool: createMockPgPool() })
);

test('Supavisor single-transaction SET LOCAL RLS contract (no cross-checkout leakage)', async () => {
  const pool = createMockPgPool();
  const store = createV3PostgresStore({ pool });
  assert.equal(store.pool, pool);

  const c1 = await pool.connect();
  try {
    await c1.query('BEGIN');
    await c1.query("SET LOCAL request.jwt.claim.sub = 'usr_tenant_a'");
    const res1 = await c1.query("SELECT current_setting('request.jwt.claim.sub', true) AS sub");
    assert.equal(res1.rows[0].sub, 'usr_tenant_a');
    await c1.query('COMMIT');
  } finally {
    c1.release();
  }

  const c2 = await pool.connect();
  try {
    const res2 = await c2.query("SELECT current_setting('request.jwt.claim.sub', true) AS sub");
    assert.equal(res2.rows[0].sub, null, 'SET LOCAL must not leak across pooled checkouts');
  } finally {
    c2.release();
  }
});

// Sanity check: actorToUuid is deterministic across both stores
test('Shared actorToUuid determinism', () => {
  assert.equal(actorToUuid('usr_john'), actorToUuid('usr_john'));
  assert.notEqual(actorToUuid('usr_john'), actorToUuid('usr_ravi'));
});
