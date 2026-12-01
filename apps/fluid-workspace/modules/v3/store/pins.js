import {
  V3StoreError,
  clone,
  getCardAccess,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export function createMemoryPinsDomain(ctx) {
  const { spaces, homePinsByUser, requireSpace, requireMembership, getPublishedRevision } = ctx;

  function resolveHomePinMetadata(actor, pin) {
    try {
      const space = spaces.get(pin.spaceId);
      if (!space || space.archivedAt) return null;
      const member = space.members.get(actor.id);
      if (!member) return null;
      const doc = getPublishedRevision(space).document;
      const card = (doc.cards || []).find((c) => c.id === pin.cardId);
      if (!card || getCardAccess(card, member.role) === 'none') return null;
      return {
        ...clone(pin),
        title: card.title || pin.title || 'Card',
        icon: card.icon || pin.icon || 'orbit',
        spaceName: doc.name || space.name || pin.spaceName || null,
      };
    } catch {
      return null;
    }
  }

  async function listHomePins(rawActor) {
    const actor = normalizeActor(rawActor);
    const rawPins = homePinsByUser.get(actor.id) || [];
    const resolved = [];
    for (const pin of rawPins) {
      const enriched = resolveHomePinMetadata(actor, pin);
      if (enriched) resolved.push(enriched);
    }
    return resolved.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }

  async function addHomePin(rawActor, { spaceId, cardId, position = null, title = null, icon = null, spaceName = null } = {}) {
    const actor = normalizeActor(rawActor);
    if (!spaceId || !cardId) {
      throw new V3StoreError(400, 'INVALID_PIN_REQUEST', 'spaceId and cardId are required.');
    }
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      if (member.role !== 'owner') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
      throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    }
    if (getCardAccess(card, member.role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }

    let pins = homePinsByUser.get(actor.id);
    if (!pins) {
      pins = [];
      homePinsByUser.set(actor.id, pins);
    }

    let pin = pins.find((p) => p.spaceId === spaceId && p.cardId === cardId);
    if (!pin) {
      const nextPos = Number.isInteger(position) && position >= 0 ? position : pins.length;
      pin = {
        id: shortId('pin'),
        userId: actor.id,
        spaceId,
        cardId,
        title: title || card.title || 'Card',
        icon: icon || card.icon || 'orbit',
        spaceName: spaceName || doc.name || space.name || null,
        position: nextPos,
        createdAt: nowIso(),
      };
      pins.push(pin);
      pins.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
      pins.forEach((p, idx) => { p.position = idx; });
    } else if (Number.isInteger(position) && position >= 0) {
      pin.position = position;
      pins.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
      pins.forEach((p, idx) => { p.position = idx; });
    }

    const enrichedPins = await listHomePins(actor);
    const enrichedPin = enrichedPins.find((p) => p.id === pin.id) || clone(pin);
    return { pin: enrichedPin, pins: enrichedPins };
  }

  async function removeHomePin(rawActor, pinIdOrOpts) {
    const actor = normalizeActor(rawActor);
    const pinId = typeof pinIdOrOpts === 'string' ? pinIdOrOpts : pinIdOrOpts?.pinId;
    if (!pinId || typeof pinId !== 'string') {
      throw new V3StoreError(400, 'INVALID_PIN_ID', 'pinId is required.');
    }
    const pins = homePinsByUser.get(actor.id) || [];
    const idx = pins.findIndex((p) => p.id === pinId);
    if (idx === -1) {
      throw new V3StoreError(404, 'PIN_NOT_FOUND', `Pin "${pinId}" not found.`);
    }
    pins.splice(idx, 1);
    pins.forEach((p, pos) => { p.position = pos; });
    const remaining = await listHomePins(actor);
    return { deletedId: pinId, pins: remaining };
  }

  async function reorderHomePins(rawActor, orderedPinIdsOrPayload) {
    const actor = normalizeActor(rawActor);
    const rawList = Array.isArray(orderedPinIdsOrPayload)
      ? orderedPinIdsOrPayload
      : orderedPinIdsOrPayload?.orderedPinIds;
    if (!Array.isArray(rawList)) {
      throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'orderedPinIds must be an array of pin IDs.');
    }
    const orderedIds = [];
    const seen = new Set();
    for (const id of rawList) {
      if (typeof id !== 'string' || !id.trim()) {
        throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'Each pin ID must be a non-empty string.');
      }
      const cleanId = id.trim();
      if (!seen.has(cleanId)) {
        seen.add(cleanId);
        orderedIds.push(cleanId);
      }
    }
    const pins = homePinsByUser.get(actor.id) || [];
    const byId = new Map(pins.map((p) => [p.id, p]));
    const next = [];
    for (const id of orderedIds) {
      const item = byId.get(id);
      if (item) {
        next.push(item);
        byId.delete(id);
      }
    }
    for (const leftover of byId.values()) next.push(leftover);
    next.forEach((p, idx) => { p.position = idx; });
    homePinsByUser.set(actor.id, next);
    return listHomePins(actor);
  }

  return { listHomePins, addHomePin, removeHomePin, reorderHomePins };
}

export function createPostgresPinsDomain(ctx) {
  const { pool, loadSpaceWithRole, loadRevisionDoc } = ctx;

  async function listHomePins(rawActor) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(
      `SELECT p.id, p.user_id, p.space_id, p.card_id, p.position, p.created_at,
              s.name AS space_name, m.role AS member_role, r.document_json AS pub_doc
       FROM public.home_pins p
       JOIN public.spaces s ON s.id = p.space_id AND s.archived_at IS NULL
       JOIN public.space_members m ON m.space_id = s.id AND m.user_id = p.user_id
       LEFT JOIN public.space_revisions r ON r.id = s.published_revision_id
       WHERE p.user_id = $1::uuid
       ORDER BY p.position ASC, p.created_at ASC`,
      [actor.uuid]
    );
    const pins = [];
    for (const row of rows) {
      const doc = row.pub_doc || {};
      const card = (doc.cards || []).find((c) => c.id === row.card_id);
      if (!card || getCardAccess(card, row.member_role) === 'none') continue;
      pins.push({
        id: row.id,
        userId: actor.id,
        spaceId: row.space_id,
        cardId: row.card_id,
        title: card.title || 'Card',
        icon: card.icon || 'orbit',
        spaceName: doc.name || row.space_name || null,
        position: Number(row.position ?? 0),
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
      });
    }
    return pins;
  }

  async function renumberHomePinsInDb(actorUuid) {
    const { rows } = await pool.query(
      `SELECT id FROM public.home_pins WHERE user_id = $1::uuid ORDER BY position ASC, created_at ASC`,
      [actorUuid]
    );
    for (let idx = 0; idx < rows.length; idx += 1) {
      await pool.query(`UPDATE public.home_pins SET position = $2 WHERE id = $1`, [rows[idx].id, idx]);
    }
  }

  async function addHomePin(rawActor, { spaceId, cardId, position = null } = {}) {
    const actor = normalizeActor(rawActor);
    if (!spaceId || !cardId) {
      throw new V3StoreError(400, 'INVALID_PIN_REQUEST', 'spaceId and cardId are required.');
    }
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const doc = pubRev?.document_json || {};
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) {
      if (spaceRow.member_role !== 'owner') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
      throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    }
    if (getCardAccess(card, spaceRow.member_role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }

    const existingRes = await pool.query(
      `SELECT * FROM public.home_pins WHERE user_id = $1::uuid AND space_id = $2 AND card_id = $3 LIMIT 1`,
      [actor.uuid, spaceId, cardId]
    );
    let pinId;
    if (existingRes.rows.length > 0) {
      pinId = existingRes.rows[0].id;
      if (Number.isInteger(position) && position >= 0) {
        await pool.query(`UPDATE public.home_pins SET position = $2 WHERE id = $1`, [pinId, position]);
        await renumberHomePinsInDb(actor.uuid);
      }
    } else {
      const countRes = await pool.query(`SELECT COUNT(*)::int AS cnt FROM public.home_pins WHERE user_id = $1::uuid`, [actor.uuid]);
      const nextPos = Number.isInteger(position) && position >= 0 ? position : Number(countRes.rows[0]?.cnt || 0);
      pinId = shortId('pin');
      await pool.query(
        `INSERT INTO public.home_pins (id, tenant_id, user_id, space_id, card_id, position, created_at)
         VALUES ($1, $2, $3::uuid, $4, $5, $6, now())`,
        [pinId, spaceRow.tenant_id, actor.uuid, spaceId, cardId, nextPos]
      );
      await renumberHomePinsInDb(actor.uuid);
    }

    const pins = await listHomePins(actor);
    const pin = pins.find((p) => p.id === pinId) || pins.find((p) => p.spaceId === spaceId && p.cardId === cardId) || null;
    return { pin, pins };
  }

  async function removeHomePin(rawActor, pinIdOrOpts) {
    const actor = normalizeActor(rawActor);
    const pinId = typeof pinIdOrOpts === 'string' ? pinIdOrOpts : pinIdOrOpts?.pinId;
    if (!pinId || typeof pinId !== 'string') {
      throw new V3StoreError(400, 'INVALID_PIN_ID', 'pinId is required.');
    }
    const delRes = await pool.query(
      `DELETE FROM public.home_pins WHERE id = $1 AND user_id = $2::uuid RETURNING id`,
      [pinId, actor.uuid]
    );
    if (!delRes.rows.length) {
      throw new V3StoreError(404, 'PIN_NOT_FOUND', `Pin "${pinId}" not found.`);
    }
    await renumberHomePinsInDb(actor.uuid);
    const pins = await listHomePins(actor);
    return { deletedId: pinId, pins };
  }

  async function reorderHomePins(rawActor, orderedPinIdsOrPayload) {
    const actor = normalizeActor(rawActor);
    const rawList = Array.isArray(orderedPinIdsOrPayload)
      ? orderedPinIdsOrPayload
      : orderedPinIdsOrPayload?.orderedPinIds;
    if (!Array.isArray(rawList)) {
      throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'orderedPinIds must be an array of pin IDs.');
    }
    const orderedIds = [];
    const seen = new Set();
    for (const id of rawList) {
      if (typeof id !== 'string' || !id.trim()) {
        throw new V3StoreError(400, 'INVALID_PIN_ORDER', 'Each pin ID must be a non-empty string.');
      }
      const cleanId = id.trim();
      if (!seen.has(cleanId)) {
        seen.add(cleanId);
        orderedIds.push(cleanId);
      }
    }
    const { rows } = await pool.query(
      `SELECT id FROM public.home_pins WHERE user_id = $1::uuid ORDER BY position ASC, created_at ASC`,
      [actor.uuid]
    );
    const existingIds = new Set(rows.map((r) => r.id));
    const finalOrder = [];
    for (const id of orderedIds) {
      if (existingIds.has(id)) {
        finalOrder.push(id);
        existingIds.delete(id);
      }
    }
    for (const leftover of existingIds) finalOrder.push(leftover);
    for (let idx = 0; idx < finalOrder.length; idx += 1) {
      await pool.query(
        `UPDATE public.home_pins SET position = $2 WHERE id = $1 AND user_id = $3::uuid`,
        [finalOrder[idx], idx, actor.uuid]
      );
    }
    return listHomePins(actor);
  }

  return { listHomePins, addHomePin, removeHomePin, reorderHomePins };
}
