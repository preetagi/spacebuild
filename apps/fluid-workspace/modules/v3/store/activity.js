import {
  CONTRIBUTOR_ROLES,
  SHAPER_ROLES,
  V3StoreError,
  filterDocumentForRole,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

const MAX_ACTIVITY_LIMIT = 50;
const MAX_COMMENT_LENGTH = 2000;

function sanitizeLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 20;
  return Math.min(Math.floor(n), MAX_ACTIVITY_LIMIT);
}

export function createMemoryActivityDomain(ctx) {
  const commentsBySpace = new Map();

  function getComments(spaceId) {
    if (!commentsBySpace.has(spaceId)) commentsBySpace.set(spaceId, []);
    return commentsBySpace.get(spaceId);
  }

  function findRecord(spaceId, recordId) {
    const spaceRecords = ctx.recordsBySpace.get(spaceId);
    if (!spaceRecords) return null;
    for (const [entityId, map] of spaceRecords.entries()) {
      const rec = map.get(recordId);
      if (rec) return { entityId, record: rec };
    }
    return null;
  }

  return {
    async listRecordActivity(rawActor, spaceId, recordId, { cursor = null, limit = 20 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      const found = findRecord(spaceId, recordId);
      if (!found) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[found.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const cap = sanitizeLimit(limit);
      const isShaper = SHAPER_ROLES.has(member.role);

      const commentItems = getComments(spaceId)
        .filter((c) => c.recordId === recordId && (isShaper || c.moderationStatus === 'visible'))
        .map((c) => ({
          id: c.id,
          kind: 'comment',
          recordId: c.recordId,
          actorUserId: c.authorUserId,
          actorName: c.authorName,
          body: c.body,
          moderationStatus: c.moderationStatus,
          createdAt: c.createdAt,
        }));

      const auditItems = ctx.auditLogs
        .filter((a) => a.spaceId === spaceId && a.targetId === recordId)
        .map((a) => ({
          id: a.id,
          kind: 'audit',
          recordId,
          actorUserId: a.actorUserId,
          action: a.action,
          metadata: a.metadata || {},
          createdAt: a.createdAt,
        }));

      const combined = [...commentItems, ...auditItems].sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
        return a.id < b.id ? 1 : -1;
      });

      let startIdx = 0;
      if (cursor) {
        const idx = combined.findIndex((item) => `${item.createdAt}|${item.id}` === cursor);
        startIdx = idx >= 0 ? idx + 1 : 0;
      }
      const page = combined.slice(startIdx, startIdx + cap);
      const last = page[page.length - 1];
      const nextCursor = startIdx + cap < combined.length && last ? `${last.createdAt}|${last.id}` : null;

      return { items: page, nextCursor, limit: cap };
    },

    async addRecordComment(rawActor, spaceId, recordId, { body } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot post comments.');
      }
      const found = findRecord(spaceId, recordId);
      if (!found || found.record.archived) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[found.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }
      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) throw new V3StoreError(400, 'EMPTY_COMMENT', 'Comment body cannot be empty.');
      if (text.length > MAX_COMMENT_LENGTH) {
        throw new V3StoreError(400, 'COMMENT_TOO_LONG', `Comment exceeds ${MAX_COMMENT_LENGTH} characters.`);
      }

      const comment = {
        id: shortId('cmt'),
        spaceId,
        entityId: found.entityId,
        recordId,
        authorUserId: actor.id,
        authorName: actor.name,
        body: text,
        moderationStatus: 'visible',
        createdAt: nowIso(),
      };
      getComments(spaceId).push(comment);
      ctx.writeAudit(spaceId, actor.id, 'record.commented', 'record', recordId, { commentId: comment.id });
      return { comment };
    },

    async moderateRecordComment(rawActor, spaceId, commentId, { moderationStatus = 'hidden' } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!SHAPER_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Only owners and editors can moderate comments.');
      }
      if (moderationStatus !== 'visible' && moderationStatus !== 'hidden') {
        throw new V3StoreError(400, 'INVALID_MODERATION_STATUS', 'moderationStatus must be visible or hidden.');
      }
      const comment = getComments(spaceId).find((c) => c.id === commentId);
      if (!comment) throw new V3StoreError(404, 'COMMENT_NOT_FOUND', 'Comment not found.');
      comment.moderationStatus = moderationStatus;
      ctx.writeAudit(spaceId, actor.id, 'comment.moderated', 'record', comment.recordId, {
        commentId,
        moderationStatus,
      });
      return { comment };
    },
  };
}

export function createPostgresActivityDomain(ctx) {
  return {
    async listRecordActivity(rawActor, spaceId, recordId, { cursor = null, limit = 20 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records WHERE space_id = $1 AND id = $2`,
        [spaceId, recordId]
      );
      if (!recRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      if (!filteredDoc.entities?.[recRes.rows[0].entity_id]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const cap = sanitizeLimit(limit);
      const isShaper = SHAPER_ROLES.has(spaceRow.member_role);

      const cmtRes = await ctx.pool.query(
        `SELECT id, record_id, author_user_id, author_name, body, moderation_status, created_at
         FROM public.space_record_comments
         WHERE space_id = $1 AND record_id = $2 ${isShaper ? '' : "AND moderation_status = 'visible'"}
         ORDER BY created_at DESC, id DESC
         LIMIT 200`,
        [spaceId, recordId]
      );
      const audRes = await ctx.pool.query(
        `SELECT id, actor_user_id, action, metadata_json, created_at
         FROM public.audit_logs
         WHERE space_id = $1 AND target_id = $2
         ORDER BY created_at DESC, id DESC
         LIMIT 200`,
        [spaceId, recordId]
      );

      const combined = [
        ...cmtRes.rows.map((c) => ({
          id: c.id,
          kind: 'comment',
          recordId: c.record_id,
          actorUserId: c.author_user_id,
          actorName: c.author_name,
          body: c.body,
          moderationStatus: c.moderation_status,
          createdAt: c.created_at instanceof Date ? c.created_at.toISOString() : c.created_at,
        })),
        ...audRes.rows.map((a) => ({
          id: String(a.id),
          kind: 'audit',
          recordId,
          actorUserId: a.actor_user_id,
          action: a.action,
          metadata: a.metadata_json || {},
          createdAt: a.created_at instanceof Date ? a.created_at.toISOString() : a.created_at,
        })),
      ].sort((a, b) => {
        if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
        return a.id < b.id ? 1 : -1;
      });

      let startIdx = 0;
      if (cursor) {
        const idx = combined.findIndex((item) => `${item.createdAt}|${item.id}` === cursor);
        startIdx = idx >= 0 ? idx + 1 : 0;
      }
      const page = combined.slice(startIdx, startIdx + cap);
      const last = page[page.length - 1];
      const nextCursor = startIdx + cap < combined.length && last ? `${last.createdAt}|${last.id}` : null;

      return { items: page, nextCursor, limit: cap };
    },

    async addRecordComment(rawActor, spaceId, recordId, { body } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot post comments.');
      }
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records WHERE space_id = $1 AND id = $2 AND archived = false`,
        [spaceId, recordId]
      );
      if (!recRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const entityId = recRes.rows[0].entity_id;
      if (!filteredDoc.entities?.[entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const text = typeof body === 'string' ? body.trim() : '';
      if (!text) throw new V3StoreError(400, 'EMPTY_COMMENT', 'Comment body cannot be empty.');
      if (text.length > MAX_COMMENT_LENGTH) {
        throw new V3StoreError(400, 'COMMENT_TOO_LONG', `Comment exceeds ${MAX_COMMENT_LENGTH} characters.`);
      }

      const id = shortId('cmt');
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_record_comments
           (id, tenant_id, space_id, entity_id, record_id, author_user_id, author_name, body, moderation_status)
         VALUES ($1, $2, $3, $4, $5, $6::uuid, $7, $8, 'visible')
         RETURNING *`,
        [id, spaceRow.tenant_id, spaceId, entityId, recordId, actor.uuid, actor.name, text]
      );
      const c = rows[0];
      return {
        comment: {
          id: c.id,
          spaceId: c.space_id,
          entityId: c.entity_id,
          recordId: c.record_id,
          authorUserId: c.author_user_id,
          authorName: c.author_name,
          body: c.body,
          moderationStatus: c.moderation_status,
          createdAt: c.created_at instanceof Date ? c.created_at.toISOString() : c.created_at,
        },
      };
    },

    async moderateRecordComment(rawActor, spaceId, commentId, { moderationStatus = 'hidden' } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!SHAPER_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Only owners and editors can moderate comments.');
      }
      if (moderationStatus !== 'visible' && moderationStatus !== 'hidden') {
        throw new V3StoreError(400, 'INVALID_MODERATION_STATUS', 'moderationStatus must be visible or hidden.');
      }
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_record_comments
         SET moderation_status = $3
         WHERE space_id = $1 AND id = $2
         RETURNING *`,
        [spaceId, commentId, moderationStatus]
      );
      if (!rows.length) throw new V3StoreError(404, 'COMMENT_NOT_FOUND', 'Comment not found.');
      const c = rows[0];
      return {
        comment: {
          id: c.id,
          spaceId: c.space_id,
          entityId: c.entity_id,
          recordId: c.record_id,
          authorUserId: c.author_user_id,
          authorName: c.author_name,
          body: c.body,
          moderationStatus: c.moderation_status,
          createdAt: c.created_at instanceof Date ? c.created_at.toISOString() : c.created_at,
        },
      };
    },
  };
}
