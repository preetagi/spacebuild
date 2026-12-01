import {
  CONTRIBUTOR_ROLES,
  V3StoreError,
  clone,
  filterDocumentForRole,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export const CURRENT_SCHEDULE_VERSION = 1;
const MIN_EASE = 1.3;
const DEFAULT_EASE = 2.5;
const MAX_DUE_LIMIT = 50;

/**
 * Deterministic UTC SM-2 spaced repetition calculation.
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy
 */
export function computeNextSm2Schedule(prior, rating, nowUtcIso = nowIso()) {
  const r = Number(rating);
  if (!Number.isInteger(r) || r < 1 || r > 4) {
    throw new V3StoreError(400, 'INVALID_REVIEW_RATING', 'Rating must be an integer between 1 (Again) and 4 (Easy).');
  }
  const priorInterval = Math.max(0, Number(prior?.intervalDays ?? 0));
  const priorEase = Math.max(MIN_EASE, Number(prior?.easeFactor ?? DEFAULT_EASE));
  const priorReps = Math.max(0, Number(prior?.repetitions ?? 0));

  let nextReps = priorReps;
  let nextInterval = priorInterval;
  let nextEase = priorEase;

  if (r === 1) {
    // Again -> reset repetitions, review tomorrow (1 day)
    nextReps = 0;
    nextInterval = 1;
    nextEase = Math.max(MIN_EASE, Number((priorEase - 0.2).toFixed(2)));
  } else if (r === 2) {
    // Hard -> modest growth, slight ease drop
    nextReps = priorReps + 1;
    nextInterval = priorInterval <= 0 ? 1 : Math.max(1, Math.round(priorInterval * 1.2));
    nextEase = Math.max(MIN_EASE, Number((priorEase - 0.15).toFixed(2)));
  } else if (r === 3) {
    // Good -> standard SM-2 progression
    nextReps = priorReps + 1;
    if (nextReps === 1) nextInterval = 1;
    else if (nextReps === 2) nextInterval = 6;
    else nextInterval = Math.max(1, Math.round(priorInterval * priorEase));
    nextEase = Number(priorEase.toFixed(2));
  } else {
    // Easy -> accelerated interval and ease bonus
    nextReps = priorReps + 1;
    if (nextReps === 1) nextInterval = 4;
    else nextInterval = Math.max(2, Math.round(priorInterval * priorEase * 1.3));
    nextEase = Number((priorEase + 0.15).toFixed(2));
  }

  const nowMs = Date.parse(nowUtcIso);
  const nextDueAtUtc = new Date(nowMs + nextInterval * 86400_000).toISOString();

  return {
    scheduleVersion: CURRENT_SCHEDULE_VERSION,
    priorIntervalDays: priorInterval,
    nextIntervalDays: nextInterval,
    priorEase: Number(priorEase.toFixed(2)),
    nextEase,
    repetitions: nextReps,
    nextDueAtUtc,
    reviewedAtUtc: new Date(nowMs).toISOString(),
  };
}

export function createMemorySpacedReviewDomain(ctx) {
  const schedulesBySpace = new Map();
  const historyBySpace = new Map();

  function getSchedules(spaceId) {
    if (!schedulesBySpace.has(spaceId)) schedulesBySpace.set(spaceId, new Map());
    return schedulesBySpace.get(spaceId);
  }

  function getHistory(spaceId) {
    if (!historyBySpace.has(spaceId)) historyBySpace.set(spaceId, []);
    return historyBySpace.get(spaceId);
  }

  function findRecord(spaceId, recordId) {
    const entities = ctx.recordsBySpace.get(spaceId);
    if (!entities) return null;
    for (const [entityId, map] of entities.entries()) {
      const rec = map.get(recordId);
      if (rec) return { entityId, record: rec };
    }
    return null;
  }

  return {
    async listDueReviews(rawActor, spaceId, { entityId = null, asOfUtc = null, limit = 20, offset = 0 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);

      const cutoffMs = asOfUtc ? Date.parse(asOfUtc) : Date.now();
      const cap = Math.min(Math.max(1, Number(limit) || 20), MAX_DUE_LIMIT);
      const skip = Math.max(0, Number(offset) || 0);
      const schedules = getSchedules(spaceId);
      const spaceRecords = ctx.recordsBySpace.get(spaceId) || new Map();

      const dueItems = [];
      for (const [eid, recMap] of spaceRecords.entries()) {
        if (entityId && eid !== entityId) continue;
        if (!filteredDoc.entities?.[eid]) continue;
        for (const rec of recMap.values()) {
          if (rec.archived) continue;
          const sched = schedules.get(rec.id) || {
            id: null,
            spaceId,
            entityId: eid,
            recordId: rec.id,
            scheduleVersion: CURRENT_SCHEDULE_VERSION,
            intervalDays: 0,
            easeFactor: DEFAULT_EASE,
            repetitions: 0,
            dueAtUtc: rec.created_at || nowIso(),
            lastReviewedAtUtc: null,
            archived: false,
            version: 0,
          };
          if (sched.archived) continue;
          if (Date.parse(sched.dueAtUtc) <= cutoffMs) {
            dueItems.push({ record: clone(rec), schedule: clone(sched) });
          }
        }
      }

      dueItems.sort((a, b) => (a.schedule.dueAtUtc < b.schedule.dueAtUtc ? -1 : 1));
      const page = dueItems.slice(skip, skip + cap);
      return {
        items: page,
        totalDue: dueItems.length,
        limit: cap,
        offset: skip,
        hasMore: skip + cap < dueItems.length,
      };
    },

    async rateReviewRecord(rawActor, spaceId, recordId, { rating, expectedVersion = null, nowUtcOverride = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot submit spaced review ratings.');
      }
      const found = findRecord(spaceId, recordId);
      if (!found || found.record.archived) {
        throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Active record not found for review.');
      }
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[found.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const schedules = getSchedules(spaceId);
      const existing = schedules.get(recordId);
      const currentVersion = existing ? existing.version : 0;
      if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== currentVersion) {
        throw new V3StoreError(409, 'REVIEW_VERSION_CONFLICT', 'Review schedule was updated by another session.', {
          expectedVersion: Number(expectedVersion),
          actualVersion: currentVersion,
        });
      }

      const calc = computeNextSm2Schedule(existing, rating, nowUtcOverride || nowIso());
      const nextSchedule = {
        id: existing?.id || shortId('rvs'),
        spaceId,
        entityId: found.entityId,
        recordId,
        scheduleVersion: calc.scheduleVersion,
        intervalDays: calc.nextIntervalDays,
        easeFactor: calc.nextEase,
        repetitions: calc.repetitions,
        dueAtUtc: calc.nextDueAtUtc,
        lastReviewedAtUtc: calc.reviewedAtUtc,
        archived: false,
        version: currentVersion + 1,
        updatedAt: calc.reviewedAtUtc,
      };
      schedules.set(recordId, nextSchedule);

      const historyEntry = {
        id: shortId('rvh'),
        spaceId,
        entityId: found.entityId,
        recordId,
        scheduleVersion: calc.scheduleVersion,
        rating: Number(rating),
        priorIntervalDays: calc.priorIntervalDays,
        nextIntervalDays: calc.nextIntervalDays,
        priorEase: calc.priorEase,
        nextEase: calc.nextEase,
        nextDueAtUtc: calc.nextDueAtUtc,
        reviewedBy: actor.id,
        reviewedAtUtc: calc.reviewedAtUtc,
      };
      getHistory(spaceId).push(historyEntry);
      ctx.writeAudit(spaceId, actor.id, 'review.rated', 'record', recordId, {
        rating: Number(rating),
        nextDueAtUtc: calc.nextDueAtUtc,
        intervalDays: calc.nextIntervalDays,
      });

      return { schedule: clone(nextSchedule), historyEntry: clone(historyEntry) };
    },

    async listReviewHistory(rawActor, spaceId, recordId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const entries = getHistory(spaceId)
        .filter((h) => h.recordId === recordId)
        .sort((a, b) => (a.reviewedAtUtc < b.reviewedAtUtc ? 1 : -1));
      return { history: clone(entries) };
    },
  };
}

export function createPostgresSpacedReviewDomain(ctx) {
  function mapSchedule(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      entityId: r.entity_id,
      recordId: r.record_id,
      scheduleVersion: Number(r.schedule_version || 1),
      intervalDays: Number(r.interval_days || 0),
      easeFactor: Number(r.ease_factor || DEFAULT_EASE),
      repetitions: Number(r.repetitions || 0),
      dueAtUtc: r.due_at_utc instanceof Date ? r.due_at_utc.toISOString() : r.due_at_utc,
      lastReviewedAtUtc: r.last_reviewed_at_utc instanceof Date ? r.last_reviewed_at_utc.toISOString() : r.last_reviewed_at_utc,
      archived: Boolean(r.archived),
      version: Number(r.version || 1),
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
    };
  }

  return {
    async listDueReviews(rawActor, spaceId, { entityId = null, asOfUtc = null, limit = 20, offset = 0 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);
      const visibleEntities = Object.keys(filteredDoc.entities || {});
      if (visibleEntities.length === 0) return { items: [], totalDue: 0, limit: 20, offset: 0, hasMore: false };

      const cutoff = asOfUtc ? new Date(asOfUtc).toISOString() : nowIso();
      const cap = Math.min(Math.max(1, Number(limit) || 20), MAX_DUE_LIMIT);
      const skip = Math.max(0, Number(offset) || 0);

      const params = [spaceId, entityId ? [entityId] : visibleEntities, cutoff];
      const { rows } = await ctx.pool.query(
        `SELECT r.id AS rec_id, r.entity_id, r.values_json, r.record_version, r.updated_at,
                s.id AS sched_id, s.schedule_version, s.interval_days, s.ease_factor, s.repetitions,
                COALESCE(s.due_at_utc, r.updated_at) AS effective_due_at,
                s.last_reviewed_at_utc, COALESCE(s.version, 0) AS sched_version
         FROM public.space_records r
         LEFT JOIN public.space_review_schedules s ON s.space_id = r.space_id AND s.record_id = r.id
         WHERE r.space_id = $1
           AND r.entity_id = ANY($2::text[])
           AND r.archived = false
           AND COALESCE(s.archived, false) = false
           AND COALESCE(s.due_at_utc, r.updated_at) <= $3::timestamptz
         ORDER BY effective_due_at ASC`,
        params
      );

      const page = rows.slice(skip, skip + cap).map((r) => ({
        record: {
          id: r.rec_id,
          spaceId,
          entityId: r.entity_id,
          values: r.values_json || {},
          record_version: Number(r.record_version || 1),
          archived: false,
          created_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
          updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
        },
        schedule: {
          id: r.sched_id || null,
          spaceId,
          entityId: r.entity_id,
          recordId: r.rec_id,
          scheduleVersion: Number(r.schedule_version || CURRENT_SCHEDULE_VERSION),
          intervalDays: Number(r.interval_days || 0),
          easeFactor: Number(r.ease_factor || DEFAULT_EASE),
          repetitions: Number(r.repetitions || 0),
          dueAtUtc: r.effective_due_at instanceof Date ? r.effective_due_at.toISOString() : r.effective_due_at,
          lastReviewedAtUtc: r.last_reviewed_at_utc instanceof Date ? r.last_reviewed_at_utc.toISOString() : r.last_reviewed_at_utc,
          archived: false,
          version: Number(r.sched_version || 0),
        },
      }));

      return { items: page, totalDue: rows.length, limit: cap, offset: skip, hasMore: skip + cap < rows.length };
    },

    async rateReviewRecord(rawActor, spaceId, recordId, { rating, expectedVersion = null, nowUtcOverride = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot submit spaced review ratings.');
      }
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records WHERE space_id = $1 AND id = $2 AND archived = false`,
        [spaceId, recordId]
      );
      if (!recRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Active record not found for review.');
      const entityId = recRes.rows[0].entity_id;
      if (!filteredDoc.entities?.[entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const existingRes = await ctx.pool.query(
        `SELECT * FROM public.space_review_schedules WHERE space_id = $1 AND record_id = $2`,
        [spaceId, recordId]
      );
      const existing = existingRes.rows[0] ? mapSchedule(existingRes.rows[0]) : null;
      const currentVersion = existing ? existing.version : 0;
      if (expectedVersion !== null && expectedVersion !== undefined && Number(expectedVersion) !== currentVersion) {
        throw new V3StoreError(409, 'REVIEW_VERSION_CONFLICT', 'Review schedule was updated by another session.', {
          expectedVersion: Number(expectedVersion),
          actualVersion: currentVersion,
        });
      }

      const calc = computeNextSm2Schedule(existing, rating, nowUtcOverride || nowIso());
      let schedRow;
      if (!existing) {
        const res = await ctx.pool.query(
          `INSERT INTO public.space_review_schedules
             (id, tenant_id, space_id, entity_id, record_id, schedule_version, interval_days, ease_factor, repetitions, due_at_utc, last_reviewed_at_utc, archived, version, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, false, 1, $11::timestamptz)
           RETURNING *`,
          [shortId('rvs'), spaceRow.tenant_id, spaceId, entityId, recordId, calc.scheduleVersion, calc.nextIntervalDays, String(calc.nextEase), calc.repetitions, calc.nextDueAtUtc, calc.reviewedAtUtc]
        );
        schedRow = res.rows[0];
      } else {
        const res = await ctx.pool.query(
          `UPDATE public.space_review_schedules
           SET schedule_version = $3, interval_days = $4, ease_factor = $5, repetitions = $6,
               due_at_utc = $7::timestamptz, last_reviewed_at_utc = $8::timestamptz, version = version + 1, updated_at = $8::timestamptz
           WHERE space_id = $1 AND record_id = $2 AND version = $9
           RETURNING *`,
          [spaceId, recordId, calc.scheduleVersion, calc.nextIntervalDays, String(calc.nextEase), calc.repetitions, calc.nextDueAtUtc, calc.reviewedAtUtc, currentVersion]
        );
        if (!res.rows.length) {
          throw new V3StoreError(409, 'REVIEW_VERSION_CONFLICT', 'Concurrent review update detected.');
        }
        schedRow = res.rows[0];
      }

      const histRes = await ctx.pool.query(
        `INSERT INTO public.space_review_history
           (id, tenant_id, space_id, entity_id, record_id, schedule_version, rating, prior_interval_days, next_interval_days, prior_ease, next_ease, next_due_at_utc, reviewed_by, reviewed_at_utc)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::uuid, $14::timestamptz)
         RETURNING *`,
        [shortId('rvh'), spaceRow.tenant_id, spaceId, entityId, recordId, calc.scheduleVersion, Number(rating), calc.priorIntervalDays, calc.nextIntervalDays, String(calc.priorEase), String(calc.nextEase), calc.nextDueAtUtc, actor.uuid, calc.reviewedAtUtc]
      );

      const h = histRes.rows[0];
      return {
        schedule: mapSchedule(schedRow),
        historyEntry: {
          id: h.id,
          spaceId: h.space_id,
          entityId: h.entity_id,
          recordId: h.record_id,
          scheduleVersion: Number(h.schedule_version),
          rating: Number(h.rating),
          priorIntervalDays: Number(h.prior_interval_days),
          nextIntervalDays: Number(h.next_interval_days),
          priorEase: Number(h.prior_ease),
          nextEase: Number(h.next_ease),
          nextDueAtUtc: h.next_due_at_utc instanceof Date ? h.next_due_at_utc.toISOString() : h.next_due_at_utc,
          reviewedBy: h.reviewed_by,
          reviewedAtUtc: h.reviewed_at_utc instanceof Date ? h.reviewed_at_utc.toISOString() : h.reviewed_at_utc,
        },
      };
    },

    async listReviewHistory(rawActor, spaceId, recordId) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_review_history
         WHERE space_id = $1 AND record_id = $2
         ORDER BY reviewed_at_utc DESC`,
        [spaceId, recordId]
      );
      return {
        history: rows.map((h) => ({
          id: h.id,
          spaceId: h.space_id,
          entityId: h.entity_id,
          recordId: h.record_id,
          scheduleVersion: Number(h.schedule_version),
          rating: Number(h.rating),
          priorIntervalDays: Number(h.prior_interval_days),
          nextIntervalDays: Number(h.next_interval_days),
          priorEase: Number(h.prior_ease),
          nextEase: Number(h.next_ease),
          nextDueAtUtc: h.next_due_at_utc instanceof Date ? h.next_due_at_utc.toISOString() : h.next_due_at_utc,
          reviewedBy: h.reviewed_by,
          reviewedAtUtc: h.reviewed_at_utc instanceof Date ? h.reviewed_at_utc.toISOString() : h.reviewed_at_utc,
        })),
      };
    },
  };
}
