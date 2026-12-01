import { createV3SpaceStore } from './store.js';
import { V3StoreError, normalizeActor } from './store/shared.js';
import {
  evaluateApprovalPredicate,
  sanitizeDocumentForRemix,
} from '../../../../dist/v3/index.js';
import { createPostgresSpacesDomain } from './store/spaces.js';
import { createPostgresRecordsDomain } from './store/records.js';
import { createPostgresDocsDomain } from './store/docs.js';
import { createPostgresNebulaDomain } from './store/nebula.js';
import { createPostgresJobsDomain } from './store/jobs.js';
import { createPostgresPollsDomain } from './store/polls.js';
import { createPostgresPinsDomain } from './store/pins.js';
import { createPostgresRelationsDomain } from './store/relations.js';
import { createPostgresAttachmentsDomain } from './store/attachments.js';
import { createPostgresRecurrenceDomain } from './store/recurrence.js';
import { createPostgresActivityDomain } from './store/activity.js';
import { createPostgresSpacedReviewDomain } from './store/spaced-review.js';
import { createPostgresTimeTrackingDomain } from './store/time-tracking.js';
import { createPostgresRuntimeDomain } from './store/runtime.js';

import { getCloudSqlPool } from '../../../../dist/db/index.js';

export { V3StoreError };

/**
 * Cloud SQL PostgreSQL V3 Store.
 * Falls back to in-memory createV3SpaceStore ONLY when no Postgres pool is configured (unit tests).
 */
export function createV3PostgresStore(options = {}) {
  const existingPool = options.pool || getCloudSqlPool(options.env || process.env) || null;
  const dbUrl = options.databaseUrl || process.env.FLUID_WORKSPACE_DATABASE_URL;

  let pool = existingPool;
  if (!pool && dbUrl) {
    try {
      const pg = options.pg || globalThis.__FLUID_PG_MODULE__;
      if (pg?.Pool) {
        pool = new pg.Pool({
          connectionString: dbUrl,
          max: options.maxConnections || 5,
          idleTimeoutMillis: 30000,
          connectionTimeoutMillis: 8000,
        });
      }
    } catch (err) {
      console.warn('[V3PostgresStore] Failed to initialize pg pool:', err.message);
    }
  }

  if (!pool) {
    return createV3SpaceStore(options);
  }

  async function ensureTenant(actor) {
    const tenantId = `ten_${actor.uuid.replace(/-/g, '').slice(0, 16)}`;
    await pool.query(
      `INSERT INTO public.tenants (id, kind, name, owner_user_id)
       VALUES ($1, 'personal', $2, $3::uuid)
       ON CONFLICT (id) DO NOTHING`,
      [tenantId, `${actor.name}'s Space Mango`, actor.uuid]
    );
    return tenantId;
  }

  async function loadSpaceWithRole(actor, spaceId) {
    const { rows } = await pool.query(
      `SELECT s.*, m.role AS member_role
       FROM public.spaces s
       JOIN public.space_members m ON m.space_id = s.id AND m.user_id = $2::uuid
       WHERE s.id = $1 AND s.archived_at IS NULL`,
      [spaceId, actor.uuid]
    );
    if (!rows.length) {
      const exists = await pool.query(`SELECT id FROM public.spaces WHERE id = $1 AND archived_at IS NULL`, [spaceId]);
      if (exists.rows.length) throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Space.');
      throw new V3StoreError(404, 'SPACE_NOT_FOUND', `Space "${spaceId}" not found.`);
    }
    return rows[0];
  }

  async function loadRevisionDoc(revisionId) {
    if (!revisionId) return null;
    const { rows } = await pool.query(`SELECT * FROM public.space_revisions WHERE id = $1`, [revisionId]);
    return rows[0] || null;
  }

  async function syncCardPermissions(spaceId, cards) {
    for (const card of cards || []) {
      const perms = card.permissions || { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' };
      for (const role of ['owner', 'editor', 'member', 'viewer']) {
        const access = perms[role] || (role === 'owner' ? 'shape' : 'none');
        await pool.query(
          `INSERT INTO public.card_permissions (space_id, card_id, role, access)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT (space_id, card_id, role) DO UPDATE SET access = EXCLUDED.access`,
          [spaceId, card.id, role, access]
        );
      }
    }
  }

  async function syncEntities(spaceId, entities) {
    for (const [entId, entDef] of Object.entries(entities || {})) {
      await pool.query(
        `INSERT INTO public.space_entities (space_id, entity_id, slug, schema_json, schema_version, updated_at)
         VALUES ($1, $2, $3, $4::jsonb, 1, now())
         ON CONFLICT (space_id, entity_id)
         DO UPDATE SET slug = EXCLUDED.slug, schema_json = EXCLUDED.schema_json, schema_version = public.space_entities.schema_version + 1, updated_at = now()`,
        [spaceId, entId, entDef.slug || entId, JSON.stringify(entDef)]
      );
    }
  }

  async function syncInitialDocs(tenantId, spaceId, docs, actorUuid) {
    for (const [docId, docDef] of Object.entries(docs || {})) {
      const initialMd = docDef.initialMarkdown || '';
      const docJson = {
        type: 'doc',
        content: initialMd
          ? initialMd.split('\n').map((line) => ({ type: 'paragraph', content: line ? [{ type: 'text', text: line }] : [] }))
          : [{ type: 'paragraph', content: [] }],
      };
      await pool.query(
        `INSERT INTO public.space_docs (id, tenant_id, space_id, title, doc_json, markdown_cache, record_version, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, 1, $7::uuid, now())
         ON CONFLICT (id) DO NOTHING`,
        [docId, tenantId, spaceId, docDef.title || 'Notes', JSON.stringify(docJson), initialMd, actorUuid]
      );
    }
  }

  async function getOrCreateDesk(actor, spaceId, visibleCards) {
    const { rows } = await pool.query(
      `SELECT open_card_ids, minimized_card_ids, active_view_map
       FROM public.user_desk_state WHERE user_id = $1::uuid AND space_id = $2`,
      [actor.uuid, spaceId]
    );
    if (rows.length) {
      const r = rows[0];
      return {
        openCardIds: Array.isArray(r.open_card_ids) ? r.open_card_ids : [],
        minimizedCardIds: Array.isArray(r.minimized_card_ids) ? r.minimized_card_ids : [],
        activeViewMap: r.active_view_map && typeof r.active_view_map === 'object' ? r.active_view_map : {},
        focusedCardId: null,
      };
    }
    const defaultOpen = (visibleCards || []).slice(0, 2).map((c) => c.id);
    await pool.query(
      `INSERT INTO public.user_desk_state (user_id, space_id, open_card_ids, minimized_card_ids, active_view_map, updated_at)
       VALUES ($1::uuid, $2, $3::text[], '{}'::text[], '{}'::jsonb, now())
       ON CONFLICT (user_id, space_id) DO NOTHING`,
      [actor.uuid, spaceId, defaultOpen]
    );
    return { openCardIds: defaultOpen, minimizedCardIds: [], activeViewMap: {}, focusedCardId: null };
  }

  const pgCtx = {
    pool,
    normalizeActor,
    ensureTenant,
    loadSpaceWithRole,
    loadRevisionDoc,
    syncCardPermissions,
    syncEntities,
    syncInitialDocs,
    getOrCreateDesk,
    evaluateApprovalPredicate,
    sanitizeDocumentForRemix,
  };

  let spacesDomain, recordsDomain, jobsDomain;
  pgCtx.getRecordsDomain = () => recordsDomain;
  pgCtx.getJobsDomain = () => jobsDomain;
  pgCtx.getSharingDomain = () => spacesDomain._sharing;
  pgCtx.getSpaceDetail = (...args) => spacesDomain.getSpaceDetail(...args);

  spacesDomain = createPostgresSpacesDomain(pgCtx);
  recordsDomain = createPostgresRecordsDomain(pgCtx);
  const docsDomain = createPostgresDocsDomain(pgCtx);
  const nebulaDomain = createPostgresNebulaDomain(pgCtx);
  jobsDomain = createPostgresJobsDomain(pgCtx);
  const pollsDomain = createPostgresPollsDomain(pgCtx);
  const pinsDomain = createPostgresPinsDomain(pgCtx);
  const relationsDomain = createPostgresRelationsDomain(pgCtx);
  pgCtx.getRelationsDomain = () => relationsDomain;
  const attachmentsDomain = createPostgresAttachmentsDomain(pgCtx);
  const recurrenceDomain = createPostgresRecurrenceDomain(pgCtx);
  const activityDomain = createPostgresActivityDomain(pgCtx);
  const spacedReviewDomain = createPostgresSpacedReviewDomain(pgCtx);
  const timeTrackingDomain = createPostgresTimeTrackingDomain(pgCtx);
  const runtimeDomain = createPostgresRuntimeDomain(pgCtx);

  return {
    pool,
    ...spacesDomain,
    ...recordsDomain,
    ...docsDomain,
    ...nebulaDomain,
    ...jobsDomain,
    ...pollsDomain,
    ...pinsDomain,
    ...relationsDomain,
    ...attachmentsDomain,
    ...recurrenceDomain,
    ...activityDomain,
    ...spacedReviewDomain,
    ...timeTrackingDomain,
    ...runtimeDomain,
    async isConnected() {
      try {
        const res = await pool.query('SELECT 1 AS ok');
        return res.rows?.[0]?.ok === 1;
      } catch {
        return false;
      }
    },
  };
}
