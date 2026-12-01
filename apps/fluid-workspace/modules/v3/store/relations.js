import {
  CONTRIBUTOR_ROLES,
  V3StoreError,
  filterDocumentForRole,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

const MAX_LINK_LIMIT = 100;

function sanitizeLimit(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 50;
  return Math.min(Math.floor(n), MAX_LINK_LIMIT);
}

function resolveRelationFieldDef(document, sourceEntityId, fieldId) {
  const entity = document?.entities?.[sourceEntityId];
  if (!entity) return null;
  return entity.fields?.[fieldId] || null;
}

/**
 * Remaps link edges cleanly during a Space Remix so remixed copies never point
 * back to records in the source Space.
 */
export function remapLinksForRemix(sourceLinks = [], recordIdMap = new Map(), newSpaceId) {
  const remapped = [];
  for (const link of sourceLinks || []) {
    const nextSource = recordIdMap.get(link.sourceRecordId);
    const nextTarget = recordIdMap.get(link.targetRecordId);
    if (!nextSource || !nextTarget) continue;
    remapped.push({
      ...link,
      id: shortId('lnk'),
      spaceId: newSpaceId,
      sourceRecordId: nextSource,
      targetRecordId: nextTarget,
      createdAt: nowIso(),
    });
  }
  return remapped;
}

export function createMemoryRelationsDomain(ctx) {
  const linksBySpace = new Map();

  function getSpaceLinks(spaceId) {
    if (!linksBySpace.has(spaceId)) linksBySpace.set(spaceId, new Map());
    return linksBySpace.get(spaceId);
  }

  function findRecordInSpace(spaceId, recordId) {
    const entities = ctx.recordsBySpace.get(spaceId);
    if (!entities) return null;
    for (const [entityId, recMap] of entities.entries()) {
      const rec = recMap.get(recordId);
      if (rec && !rec.archived) return { entityId, record: rec };
    }
    return null;
  }

  function assertEntityVisible(filteredDoc, entityId) {
    if (!filteredDoc?.entities?.[entityId]) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record type.');
    }
  }

  return {
    async listRecordLinks(rawActor, spaceId, { sourceRecordId = null, targetRecordId = null, fieldId = null, limit = 50 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      const rev = ctx.getPublishedRevision(space);
      const filteredDoc = filterDocumentForRole(rev.document, member.role);
      const cap = sanitizeLimit(limit);

      const all = [...getSpaceLinks(spaceId).values()];
      const out = [];
      for (const link of all) {
        if (sourceRecordId && link.sourceRecordId !== sourceRecordId) continue;
        if (targetRecordId && link.targetRecordId !== targetRecordId) continue;
        if (fieldId && link.fieldId !== fieldId) continue;
        if (!filteredDoc.entities?.[link.sourceEntityId] || !filteredDoc.entities?.[link.targetEntityId]) continue;
        const src = findRecordInSpace(spaceId, link.sourceRecordId);
        const tgt = findRecordInSpace(spaceId, link.targetRecordId);
        if (!src || !tgt) continue;
        out.push({
          ...link,
          targetSummary: tgt.record.values,
          sourceSummary: src.record.values,
        });
        if (out.length >= cap) break;
      }
      return { links: out, limit: cap };
    },

    async createRecordLink(rawActor, spaceId, { sourceRecordId, fieldId, targetRecordId } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot link records.');
      }
      if (!sourceRecordId || !fieldId || !targetRecordId) {
        throw new V3StoreError(400, 'INVALID_RELATION', 'sourceRecordId, fieldId, and targetRecordId are required.');
      }
      const rev = ctx.getPublishedRevision(space);
      const filteredDoc = filterDocumentForRole(rev.document, member.role);

      const src = findRecordInSpace(spaceId, sourceRecordId);
      const tgt = findRecordInSpace(spaceId, targetRecordId);
      if (!src || !tgt) {
        throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Source or target record does not exist in this Space.');
      }
      assertEntityVisible(filteredDoc, src.entityId);
      assertEntityVisible(filteredDoc, tgt.entityId);

      const fieldDef = resolveRelationFieldDef(filteredDoc, src.entityId, fieldId);
      if (fieldDef?.relationTargetEntityId && fieldDef.relationTargetEntityId !== tgt.entityId) {
        throw new V3StoreError(400, 'INVALID_RELATION_TARGET', `Field "${fieldId}" requires target entity "${fieldDef.relationTargetEntityId}".`);
      }

      const spaceLinks = getSpaceLinks(spaceId);
      const cardinality = fieldDef?.relationCardinality === 'one' ? 'one' : 'many';

      // Prevent duplicate edge
      for (const existing of spaceLinks.values()) {
        if (
          existing.sourceRecordId === sourceRecordId &&
          existing.fieldId === fieldId &&
          existing.targetRecordId === targetRecordId
        ) {
          return { link: existing, deduplicated: true };
        }
      }

      // Enforce cardinality='one' by replacing existing link for (sourceRecordId, fieldId)
      if (cardinality === 'one') {
        for (const [id, existing] of spaceLinks.entries()) {
          if (existing.sourceRecordId === sourceRecordId && existing.fieldId === fieldId) {
            spaceLinks.delete(id);
          }
        }
      }

      const link = {
        id: shortId('lnk'),
        spaceId,
        sourceEntityId: src.entityId,
        sourceRecordId,
        fieldId: String(fieldId),
        targetEntityId: tgt.entityId,
        targetRecordId,
        createdBy: actor.id,
        createdAt: nowIso(),
      };
      spaceLinks.set(link.id, link);
      ctx.writeAudit(spaceId, actor.id, 'record.linked', 'record', sourceRecordId, {
        fieldId,
        targetRecordId,
        targetEntityId: tgt.entityId,
      });
      return { link, deduplicated: false };
    },

    async deleteRecordLink(rawActor, spaceId, linkId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot unlink records.');
      }
      const spaceLinks = getSpaceLinks(spaceId);
      const link = spaceLinks.get(linkId);
      if (!link) {
        throw new V3StoreError(404, 'LINK_NOT_FOUND', `Relation link "${linkId}" not found.`);
      }
      spaceLinks.delete(linkId);
      ctx.writeAudit(spaceId, actor.id, 'record.unlinked', 'record', link.sourceRecordId, {
        fieldId: link.fieldId,
        targetRecordId: link.targetRecordId,
      });
      return { deleted: true, linkId };
    },

    async cleanupLinksForRecord(spaceId, recordId) {
      const spaceLinks = getSpaceLinks(spaceId);
      let removed = 0;
      for (const [id, link] of spaceLinks.entries()) {
        if (link.sourceRecordId === recordId || link.targetRecordId === recordId) {
          spaceLinks.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
  };
}

export function createPostgresRelationsDomain(ctx) {
  return {
    async listRecordLinks(rawActor, spaceId, { sourceRecordId = null, targetRecordId = null, fieldId = null, limit = 50 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);
      const visibleEntityIds = Object.keys(filteredDoc.entities || {});
      const cap = sanitizeLimit(limit);

      if (visibleEntityIds.length === 0) return { links: [], limit: cap };

      const params = [spaceId, visibleEntityIds];
      const clauses = [
        'l.space_id = $1',
        'l.source_entity_id = ANY($2::text[])',
        'l.target_entity_id = ANY($2::text[])',
        'sr.archived = false',
        'tr.archived = false',
      ];
      if (sourceRecordId) {
        params.push(sourceRecordId);
        clauses.push(`l.source_record_id = $${params.length}`);
      }
      if (targetRecordId) {
        params.push(targetRecordId);
        clauses.push(`l.target_record_id = $${params.length}`);
      }
      if (fieldId) {
        params.push(fieldId);
        clauses.push(`l.field_id = $${params.length}`);
      }
      params.push(cap);

      const { rows } = await ctx.pool.query(
        `SELECT l.*, sr.values_json AS source_values, tr.values_json AS target_values
         FROM public.space_record_links l
         JOIN public.space_records sr ON sr.id = l.source_record_id AND sr.space_id = l.space_id
         JOIN public.space_records tr ON tr.id = l.target_record_id AND tr.space_id = l.space_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY l.created_at DESC
         LIMIT $${params.length}`,
        params
      );

      return {
        links: rows.map((r) => ({
          id: r.id,
          spaceId: r.space_id,
          sourceEntityId: r.source_entity_id,
          sourceRecordId: r.source_record_id,
          fieldId: r.field_id,
          targetEntityId: r.target_entity_id,
          targetRecordId: r.target_record_id,
          createdBy: r.created_by,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
          sourceSummary: r.source_values || {},
          targetSummary: r.target_values || {},
        })),
        limit: cap,
      };
    },

    async createRecordLink(rawActor, spaceId, { sourceRecordId, fieldId, targetRecordId } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot link records.');
      }
      if (!sourceRecordId || !fieldId || !targetRecordId) {
        throw new V3StoreError(400, 'INVALID_RELATION', 'sourceRecordId, fieldId, and targetRecordId are required.');
      }
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records
         WHERE space_id = $1 AND archived = false AND id = ANY($2::text[])`,
        [spaceId, [sourceRecordId, targetRecordId]]
      );
      const byId = new Map(recRes.rows.map((r) => [r.id, r]));
      const src = byId.get(sourceRecordId);
      const tgt = byId.get(targetRecordId);
      if (!src || !tgt) {
        throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Source or target record does not exist in this Space.');
      }
      if (!filteredDoc.entities?.[src.entity_id] || !filteredDoc.entities?.[tgt.entity_id]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record type.');
      }

      const fieldDef = resolveRelationFieldDef(filteredDoc, src.entity_id, fieldId);
      if (fieldDef?.relationTargetEntityId && fieldDef.relationTargetEntityId !== tgt.entity_id) {
        throw new V3StoreError(400, 'INVALID_RELATION_TARGET', `Field "${fieldId}" requires target entity "${fieldDef.relationTargetEntityId}".`);
      }

      if (fieldDef?.relationCardinality === 'one') {
        await ctx.pool.query(
          `DELETE FROM public.space_record_links
           WHERE space_id = $1 AND source_record_id = $2 AND field_id = $3 AND target_record_id <> $4`,
          [spaceId, sourceRecordId, fieldId, targetRecordId]
        );
      }

      const linkId = shortId('lnk');
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_record_links
           (id, tenant_id, space_id, source_entity_id, source_record_id, field_id, target_entity_id, target_record_id, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid)
         ON CONFLICT (space_id, source_record_id, field_id, target_record_id)
         DO UPDATE SET field_id = EXCLUDED.field_id
         RETURNING *`,
        [linkId, spaceRow.tenant_id, spaceId, src.entity_id, sourceRecordId, String(fieldId), tgt.entity_id, targetRecordId, actor.uuid]
      );
      const row = rows[0];
      return {
        link: {
          id: row.id,
          spaceId: row.space_id,
          sourceEntityId: row.source_entity_id,
          sourceRecordId: row.source_record_id,
          fieldId: row.field_id,
          targetEntityId: row.target_entity_id,
          targetRecordId: row.target_record_id,
          createdBy: row.created_by,
          createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : row.created_at,
        },
        deduplicated: row.id !== linkId,
      };
    },

    async deleteRecordLink(rawActor, spaceId, linkId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot unlink records.');
      }
      const { rowCount } = await ctx.pool.query(
        `DELETE FROM public.space_record_links WHERE space_id = $1 AND id = $2`,
        [spaceId, linkId]
      );
      if (!rowCount) {
        throw new V3StoreError(404, 'LINK_NOT_FOUND', `Relation link "${linkId}" not found.`);
      }
      return { deleted: true, linkId };
    },

    async cleanupLinksForRecord(spaceId, recordId) {
      const { rowCount } = await ctx.pool.query(
        `DELETE FROM public.space_record_links WHERE space_id = $1 AND (source_record_id = $2 OR target_record_id = $2)`,
        [spaceId, recordId]
      );
      return rowCount || 0;
    },
  };
}
