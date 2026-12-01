import {
  CONTRIBUTOR_ROLES,
  V3StoreError,
  clone,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

const VALID_FREQS = new Set(['DAILY', 'WEEKLY', 'MONTHLY']);
const DAY_MAP = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
const MAX_EXPANSION_OCCURRENCES = 200;

export function parseRRule(rruleStr) {
  const clean = String(rruleStr || '').trim().toUpperCase().replace(/^RRULE:/, '');
  const parts = {};
  for (const token of clean.split(';')) {
    const [k, v] = token.split('=');
    if (k && v) parts[k.trim()] = v.trim();
  }
  if (!VALID_FREQS.has(parts.FREQ)) {
    throw new V3StoreError(400, 'INVALID_RRULE', 'Recurrence rule must specify FREQ=DAILY, WEEKLY, or MONTHLY.');
  }
  const interval = Math.max(1, Math.min(Number(parts.INTERVAL || 1) || 1, 52));
  const count = parts.COUNT ? Math.max(1, Math.min(Number(parts.COUNT) || 1, MAX_EXPANSION_OCCURRENCES)) : null;
  const untilMs = parts.UNTIL ? Date.parse(parts.UNTIL) : null;
  const byDay = parts.BYDAY
    ? parts.BYDAY.split(',').map((d) => DAY_MAP[d.trim()]).filter((n) => Number.isInteger(n))
    : null;
  return { freq: parts.FREQ, interval, count, untilMs: Number.isFinite(untilMs) ? untilMs : null, byDay };
}

function getTzParts(date, timeZone) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map = {};
  for (const p of fmt.formatToParts(date)) {
    if (p.type !== 'literal') map[p.type] = Number(p.value);
  }
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour: map.hour === 24 ? 0 : map.hour,
    minute: map.minute,
    second: map.second,
  };
}

/**
 * Converts a local wall-clock timestamp in an IANA timezone to UTC ms,
 * preserving local hour/minute cleanly across DST boundaries.
 */
function zonedWallClockToUtcMs({ year, month, day, hour, minute, second }, timeZone) {
  const utcGuess = Date.UTC(year, month - 1, day, hour, minute, second);
  const guessDate = new Date(utcGuess);
  const actual = getTzParts(guessDate, timeZone);
  const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, actual.second);
  const offsetMs = actualAsUtc - utcGuess;
  return utcGuess - offsetMs;
}

function validateTimeZone(tz) {
  const safeTz = String(tz || 'UTC').trim() || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: safeTz }).format(new Date());
    return safeTz;
  } catch {
    throw new V3StoreError(400, 'INVALID_TIMEZONE', `Unknown IANA timezone "${safeTz}".`);
  }
}

/**
 * Deterministically expands recurring occurrences in [rangeStartUtc, rangeEndUtc],
 * anchoring wall-clock time in the series IANA timezone so DST shifts never drift by 1 hour.
 */
export function expandRecurrenceOccurrences({
  rrule,
  dtstartUtc,
  timezone = 'UTC',
  rangeStartUtc,
  rangeEndUtc,
  exceptions = [],
  overrides = {},
}) {
  const rule = parseRRule(rrule);
  const tz = validateTimeZone(timezone);
  const startMs = Date.parse(dtstartUtc);
  const winStart = rangeStartUtc ? Date.parse(rangeStartUtc) : startMs;
  const winEnd = rangeEndUtc ? Date.parse(rangeEndUtc) : startMs + 90 * 86400_000;
  if (!Number.isFinite(startMs) || !Number.isFinite(winStart) || !Number.isFinite(winEnd)) {
    throw new V3StoreError(400, 'INVALID_DATE_RANGE', 'Invalid recurrence start or range dates.');
  }

  const anchor = getTzParts(new Date(startMs), tz);
  const exceptionSet = new Set((exceptions || []).map((e) => String(e)));
  const occurrences = [];
  let emitted = 0;

  for (let step = 0; step < 400 && occurrences.length < MAX_EXPANSION_OCCURRENCES; step++) {
    let candidateDate;
    if (rule.freq === 'DAILY') {
      const base = new Date(Date.UTC(anchor.year, anchor.month - 1, anchor.day + step * rule.interval));
      candidateDate = { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: base.getUTCDate() };
    } else if (rule.freq === 'WEEKLY') {
      const base = new Date(Date.UTC(anchor.year, anchor.month - 1, anchor.day + step * 7 * rule.interval));
      candidateDate = { year: base.getUTCFullYear(), month: base.getUTCMonth() + 1, day: base.getUTCDate() };
    } else {
      const targetMonthIdx = anchor.month - 1 + step * rule.interval;
      const targetYear = anchor.year + Math.floor(targetMonthIdx / 12);
      const normMonth = ((targetMonthIdx % 12) + 12) % 12;
      const lastDayOfMonth = new Date(Date.UTC(targetYear, normMonth + 1, 0)).getUTCDate();
      candidateDate = { year: targetYear, month: normMonth + 1, day: Math.min(anchor.day, lastDayOfMonth) };
    }

    const occUtcMs = zonedWallClockToUtcMs(
      { ...candidateDate, hour: anchor.hour, minute: anchor.minute, second: anchor.second },
      tz
    );
    if (rule.untilMs && occUtcMs > rule.untilMs) break;
    if (rule.count && emitted >= rule.count) break;
    emitted += 1;
    if (occUtcMs > winEnd) break;

    const occKey = `${candidateDate.year}-${String(candidateDate.month).padStart(2, '0')}-${String(candidateDate.day).padStart(2, '0')}`;
    if (exceptionSet.has(occKey)) continue;

    const override = overrides?.[occKey] || null;
    const effectiveIso = override?.overrideUtc || new Date(occUtcMs).toISOString();
    const effectiveMs = Date.parse(effectiveIso);
    if (effectiveMs >= winStart && effectiveMs <= winEnd) {
      occurrences.push({
        occurrenceKey: occKey,
        scheduledAtUtc: effectiveIso,
        timezone: tz,
        isOverride: Boolean(override),
        overrideValues: override?.values || null,
      });
    }
  }

  return occurrences;
}

export function createMemoryRecurrenceDomain(ctx) {
  const rulesBySpace = new Map();
  const remindersBySpace = new Map();
  const reminderIdemIndex = new Map();

  function getRules(spaceId) {
    if (!rulesBySpace.has(spaceId)) rulesBySpace.set(spaceId, new Map());
    return rulesBySpace.get(spaceId);
  }

  function getReminders(spaceId) {
    if (!remindersBySpace.has(spaceId)) remindersBySpace.set(spaceId, new Map());
    return remindersBySpace.get(spaceId);
  }

  return {
    async upsertCalendarRule(rawActor, spaceId, { entityId, recordId, rrule, timezone = 'UTC', dtstartUtc, editScope = 'series', occurrenceKey = null, overrideValues = null, cancelOccurrence = false } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot edit calendar recurrence rules.');
      }
      if (!recordId) throw new V3StoreError(400, 'INVALID_RECURRENCE', 'recordId is required.');

      const rules = getRules(spaceId);
      const existing = rules.get(recordId);

      if (editScope === 'one') {
        if (!existing || !occurrenceKey) {
          throw new V3StoreError(400, 'INVALID_RECURRENCE', 'Existing rule and occurrenceKey are required for edit-one.');
        }
        const nextExceptions = [...existing.exceptions];
        const nextOverrides = clone(existing.overrides || {});
        if (cancelOccurrence) {
          if (!nextExceptions.includes(occurrenceKey)) nextExceptions.push(occurrenceKey);
          delete nextOverrides[occurrenceKey];
        } else {
          nextOverrides[occurrenceKey] = { ...(nextOverrides[occurrenceKey] || {}), ...(overrideValues || {}) };
        }
        const updated = {
          ...existing,
          exceptions: nextExceptions,
          overrides: nextOverrides,
          version: existing.version + 1,
          updatedBy: actor.id,
          updatedAt: nowIso(),
        };
        rules.set(recordId, updated);
        return { rule: updated };
      }

      parseRRule(rrule);
      const safeTz = validateTimeZone(timezone);
      const isoStart = new Date(Date.parse(dtstartUtc || nowIso())).toISOString();
      const rule = {
        id: existing?.id || shortId('cal'),
        spaceId,
        entityId: entityId || existing?.entityId || 'ent_events',
        recordId,
        rrule: String(rrule).trim().toUpperCase(),
        timezone: safeTz,
        dtstartUtc: isoStart,
        exceptions: existing?.exceptions || [],
        overrides: existing?.overrides || {},
        version: (existing?.version || 0) + 1,
        updatedBy: actor.id,
        updatedAt: nowIso(),
      };
      rules.set(recordId, rule);
      return { rule };
    },

    async listCalendarOccurrences(rawActor, spaceId, { rangeStartUtc, rangeEndUtc, entityId = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const rules = [...getRules(spaceId).values()].filter((r) => !entityId || r.entityId === entityId);
      const occurrences = [];
      for (const rule of rules) {
        const expanded = expandRecurrenceOccurrences({
          rrule: rule.rrule,
          dtstartUtc: rule.dtstartUtc,
          timezone: rule.timezone,
          rangeStartUtc,
          rangeEndUtc,
          exceptions: rule.exceptions,
          overrides: rule.overrides,
        });
        for (const occ of expanded) {
          occurrences.push({ ...occ, ruleId: rule.id, recordId: rule.recordId, entityId: rule.entityId, rrule: rule.rrule });
        }
      }
      occurrences.sort((a, b) => (a.scheduledAtUtc < b.scheduledAtUtc ? -1 : 1));
      return { rules, occurrences };
    },

    async scheduleReminder(rawActor, spaceId, { entityId = 'ent_events', recordId, remindAtUtc, idempotencyKey, optIn = true } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      if (!optIn) {
        throw new V3StoreError(400, 'REMINDER_OPT_IN_REQUIRED', 'Reminders require explicit user opt-in.');
      }
      if (!recordId || !remindAtUtc || !Number.isFinite(Date.parse(remindAtUtc))) {
        throw new V3StoreError(400, 'INVALID_REMINDER', 'recordId and valid remindAtUtc are required.');
      }
      const idem = String(idempotencyKey || `${spaceId}:${actor.id}:${recordId}:${new Date(remindAtUtc).toISOString()}`);
      const existing = reminderIdemIndex.get(idem);
      if (existing) return { reminder: existing, deduplicated: true };

      const reminder = {
        id: shortId('rem'),
        spaceId,
        entityId,
        recordId,
        actorUserId: actor.id,
        remindAtUtc: new Date(remindAtUtc).toISOString(),
        idempotencyKey: idem,
        optIn: true,
        status: 'scheduled',
        deliveredAt: null,
        createdAt: nowIso(),
      };
      getReminders(spaceId).set(reminder.id, reminder);
      reminderIdemIndex.set(idem, reminder);
      return { reminder, deduplicated: false };
    },

    async listReminders(rawActor, spaceId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const items = [...getReminders(spaceId).values()]
        .filter((r) => r.actorUserId === actor.id && r.status !== 'cancelled')
        .sort((a, b) => (a.remindAtUtc < b.remindAtUtc ? -1 : 1));
      return { reminders: items };
    },

    async cancelReminder(rawActor, spaceId, reminderId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const rem = getReminders(spaceId).get(reminderId);
      if (!rem || rem.actorUserId !== actor.id) {
        throw new V3StoreError(404, 'REMINDER_NOT_FOUND', 'Reminder not found.');
      }
      rem.status = 'cancelled';
      return { reminder: rem };
    },

    async deliverDueReminders(rawActor, spaceId, { nowIsoOverride = null } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      ctx.requireMembership(space, actor);
      const cutoff = nowIsoOverride ? Date.parse(nowIsoOverride) : Date.now();
      const delivered = [];
      for (const rem of getReminders(spaceId).values()) {
        if (rem.actorUserId !== actor.id) continue;
        if (rem.status !== 'scheduled' || !rem.optIn) continue;
        if (Date.parse(rem.remindAtUtc) <= cutoff) {
          rem.status = 'delivered';
          rem.deliveredAt = new Date(cutoff).toISOString();
          delivered.push(clone(rem));
        }
      }
      return { delivered };
    },
  };
}

export function createPostgresRecurrenceDomain(ctx) {
  function mapRule(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      entityId: r.entity_id,
      recordId: r.record_id,
      rrule: r.rrule,
      timezone: r.timezone,
      dtstartUtc: r.dtstart_utc instanceof Date ? r.dtstart_utc.toISOString() : r.dtstart_utc,
      exceptions: Array.isArray(r.exceptions_json) ? r.exceptions_json : [],
      overrides: r.overrides_json && typeof r.overrides_json === 'object' ? r.overrides_json : {},
      version: Number(r.version || 1),
      updatedBy: r.updated_by,
      updatedAt: r.updated_at instanceof Date ? r.updated_at.toISOString() : r.updated_at,
    };
  }

  function mapReminder(r) {
    return {
      id: r.id,
      spaceId: r.space_id,
      entityId: r.entity_id,
      recordId: r.record_id,
      actorUserId: r.actor_user_id,
      remindAtUtc: r.remind_at_utc instanceof Date ? r.remind_at_utc.toISOString() : r.remind_at_utc,
      idempotencyKey: r.idempotency_key,
      optIn: Boolean(r.opt_in),
      status: r.status,
      deliveredAt: r.delivered_at instanceof Date ? r.delivered_at.toISOString() : r.delivered_at,
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
    };
  }

  return {
    async upsertCalendarRule(rawActor, spaceId, { entityId, recordId, rrule, timezone = 'UTC', dtstartUtc, editScope = 'series', occurrenceKey = null, overrideValues = null, cancelOccurrence = false } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot edit calendar recurrence rules.');
      }
      if (!recordId) throw new V3StoreError(400, 'INVALID_RECURRENCE', 'recordId is required.');

      const existingRes = await ctx.pool.query(
        `SELECT * FROM public.space_calendar_rules WHERE space_id = $1 AND record_id = $2`,
        [spaceId, recordId]
      );
      const existing = existingRes.rows[0] ? mapRule(existingRes.rows[0]) : null;

      if (editScope === 'one') {
        if (!existing || !occurrenceKey) {
          throw new V3StoreError(400, 'INVALID_RECURRENCE', 'Existing rule and occurrenceKey are required for edit-one.');
        }
        const nextExceptions = [...existing.exceptions];
        const nextOverrides = clone(existing.overrides || {});
        if (cancelOccurrence) {
          if (!nextExceptions.includes(occurrenceKey)) nextExceptions.push(occurrenceKey);
          delete nextOverrides[occurrenceKey];
        } else {
          nextOverrides[occurrenceKey] = { ...(nextOverrides[occurrenceKey] || {}), ...(overrideValues || {}) };
        }
        const { rows } = await ctx.pool.query(
          `UPDATE public.space_calendar_rules
           SET exceptions_json = $3::jsonb, overrides_json = $4::jsonb, version = version + 1, updated_by = $5::uuid, updated_at = now()
           WHERE space_id = $1 AND record_id = $2
           RETURNING *`,
          [spaceId, recordId, JSON.stringify(nextExceptions), JSON.stringify(nextOverrides), actor.uuid]
        );
        return { rule: mapRule(rows[0]) };
      }

      parseRRule(rrule);
      const safeTz = validateTimeZone(timezone);
      const isoStart = new Date(Date.parse(dtstartUtc || nowIso())).toISOString();
      const ruleId = existing?.id || shortId('cal');
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_calendar_rules
           (id, tenant_id, space_id, entity_id, record_id, rrule, timezone, dtstart_utc, exceptions_json, overrides_json, version, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, '[]'::jsonb, '{}'::jsonb, 1, $9::uuid, now())
         ON CONFLICT (space_id, record_id)
         DO UPDATE SET rrule = EXCLUDED.rrule, timezone = EXCLUDED.timezone, dtstart_utc = EXCLUDED.dtstart_utc,
                       version = public.space_calendar_rules.version + 1, updated_by = EXCLUDED.updated_by, updated_at = now()
         RETURNING *`,
        [ruleId, spaceRow.tenant_id, spaceId, entityId || existing?.entityId || 'ent_events', recordId, String(rrule).trim().toUpperCase(), safeTz, isoStart, actor.uuid]
      );
      return { rule: mapRule(rows[0]) };
    },

    async listCalendarOccurrences(rawActor, spaceId, { rangeStartUtc, rangeEndUtc, entityId = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const params = [spaceId];
      let sqlStr = `SELECT * FROM public.space_calendar_rules WHERE space_id = $1`;
      if (entityId) {
        params.push(entityId);
        sqlStr += ` AND entity_id = $2`;
      }
      const { rows } = await ctx.pool.query(sqlStr, params);
      const rules = rows.map(mapRule);
      const occurrences = [];
      for (const rule of rules) {
        const expanded = expandRecurrenceOccurrences({
          rrule: rule.rrule,
          dtstartUtc: rule.dtstartUtc,
          timezone: rule.timezone,
          rangeStartUtc,
          rangeEndUtc,
          exceptions: rule.exceptions,
          overrides: rule.overrides,
        });
        for (const occ of expanded) {
          occurrences.push({ ...occ, ruleId: rule.id, recordId: rule.recordId, entityId: rule.entityId, rrule: rule.rrule });
        }
      }
      occurrences.sort((a, b) => (a.scheduledAtUtc < b.scheduledAtUtc ? -1 : 1));
      return { rules, occurrences };
    },

    async scheduleReminder(rawActor, spaceId, { entityId = 'ent_events', recordId, remindAtUtc, idempotencyKey, optIn = true } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!optIn) {
        throw new V3StoreError(400, 'REMINDER_OPT_IN_REQUIRED', 'Reminders require explicit user opt-in.');
      }
      if (!recordId || !remindAtUtc || !Number.isFinite(Date.parse(remindAtUtc))) {
        throw new V3StoreError(400, 'INVALID_REMINDER', 'recordId and valid remindAtUtc are required.');
      }
      const isoRemind = new Date(remindAtUtc).toISOString();
      const idem = String(idempotencyKey || `${spaceId}:${actor.uuid}:${recordId}:${isoRemind}`);
      const id = shortId('rem');
      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_reminders
           (id, tenant_id, space_id, entity_id, record_id, actor_user_id, remind_at_utc, idempotency_key, opt_in, status)
         VALUES ($1, $2, $3, $4, $5, $6::uuid, $7::timestamptz, $8, true, 'scheduled')
         ON CONFLICT (idempotency_key) DO UPDATE SET opt_in = EXCLUDED.opt_in
         RETURNING *`,
        [id, spaceRow.tenant_id, spaceId, entityId, recordId, actor.uuid, isoRemind, idem]
      );
      return { reminder: mapReminder(rows[0]), deduplicated: rows[0].id !== id };
    },

    async listReminders(rawActor, spaceId) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const { rows } = await ctx.pool.query(
        `SELECT * FROM public.space_reminders
         WHERE space_id = $1 AND actor_user_id = $2::uuid AND status <> 'cancelled'
         ORDER BY remind_at_utc ASC`,
        [spaceId, actor.uuid]
      );
      return { reminders: rows.map(mapReminder) };
    },

    async cancelReminder(rawActor, spaceId, reminderId) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_reminders SET status = 'cancelled'
         WHERE space_id = $1 AND id = $2 AND actor_user_id = $3::uuid
         RETURNING *`,
        [spaceId, reminderId, actor.uuid]
      );
      if (!rows.length) throw new V3StoreError(404, 'REMINDER_NOT_FOUND', 'Reminder not found.');
      return { reminder: mapReminder(rows[0]) };
    },

    async deliverDueReminders(rawActor, spaceId, { nowIsoOverride = null } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      await ctx.loadSpaceWithRole(actor, spaceId);
      const cutoff = nowIsoOverride ? new Date(nowIsoOverride).toISOString() : nowIso();
      const { rows } = await ctx.pool.query(
        `UPDATE public.space_reminders
         SET status = 'delivered', delivered_at = $3::timestamptz
         WHERE space_id = $1 AND actor_user_id = $2::uuid AND status = 'scheduled' AND opt_in = true AND remind_at_utc <= $3::timestamptz
         RETURNING *`,
        [spaceId, actor.uuid, cutoff]
      );
      return { delivered: rows.map(mapReminder) };
    },
  };
}
