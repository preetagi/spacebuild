import crypto from 'node:crypto';
import {
  SHAPER_ROLES,
  V3StoreError,
  actorToUuid,
  clone,
  collectCardEntityIds,
  collectCardQueryIds,
  computeQueryResult,
  filterDocumentForRole,
  getCardAccess,
  hashToken,
  isOwnerOnlyPrivateCard,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export function createMemorySpaceSharingDomain(ctx) {
  const {
    reactionsBySpace,
    shareLinksByHash,
    shareLinksById,
    requireSpace,
    requireMembership,
    getPublishedRevision,
    writeAudit,
    internalCreateSpace,
    formatSpaceForActor,
    getSpaceDetail,
  } = ctx;

  function addReaction(rawActor, spaceId, { cardId, recordId = null, emoji } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    if (getCardAccess(card, member.role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }
    if (card.social?.reactionsEnabled === false) {
      throw new V3StoreError(403, 'REACTIONS_DISABLED', 'Reactions are disabled on this Card.');
    }
    if (!emoji || typeof emoji !== 'string' || !emoji.trim()) {
      throw new V3StoreError(400, 'INVALID_EMOJI', 'A reaction emoji is required.');
    }
    const cleanEmoji = emoji.trim();
    const list = reactionsBySpace.get(spaceId);
    const existingIdx = list.findIndex(
      (r) => r.cardId === cardId && (r.recordId || null) === (recordId || null) && r.userId === actor.id && r.emoji === cleanEmoji
    );
    let reaction = null;
    let toggled = 'added';
    if (existingIdx >= 0) {
      [reaction] = list.splice(existingIdx, 1);
      toggled = 'removed';
    } else {
      reaction = {
        id: shortId('rxn'), spaceId, cardId, recordId: recordId || null,
        userId: actor.id, userName: actor.name, emoji: cleanEmoji, createdAt: nowIso(),
      };
      list.push(reaction);
    }
    return { toggled, reaction: clone(reaction), ...listReactions(actor, spaceId, cardId) };
  }

  function listReactions(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    const doc = getPublishedRevision(space).document;
    const card = (doc.cards || []).find((c) => c.id === cardId);
    if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
    if (getCardAccess(card, member.role) === 'none') {
      throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
    }
    const matching = (reactionsBySpace.get(spaceId) || []).filter((r) => r.cardId === cardId);
    const counts = {};
    const viewerSet = new Set();
    for (const r of matching) {
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      if (r.userId === actor.id) viewerSet.add(r.emoji);
    }
    return {
      cardId,
      counts,
      total: matching.length,
      reactions: matching.map(clone),
      summary: {
        cardId,
        recordId: null,
        counts,
        viewerEmojis: [...viewerSet],
        totalCheers: matching.length,
        recentCelebration: matching.length > 0 ? `Cheered ${matching[matching.length - 1].emoji}` : null,
      },
    };
  }

  function createShareLink(rawActor, spaceId, { cardId = null, access = 'view', remixable = true, expiresInHours = 168 } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can create Share links.');
    if (!['view', 'use', 'shape'].includes(access)) throw new V3StoreError(400, 'INVALID_ACCESS', 'Share link access must be view, use, or shape.');
    const doc = getPublishedRevision(space).document;
    if (cardId) {
      const card = (doc.cards || []).find((c) => c.id === cardId);
      if (!card) throw new V3StoreError(404, 'CARD_NOT_FOUND', `Card "${cardId}" not found.`);
      if (getCardAccess(card, member.role) === 'none') throw new V3StoreError(403, 'FORBIDDEN', 'Cannot create a Share link for a hidden Card.');
    }
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const now = Date.now();
    const hours = Number(expiresInHours);
    const expiresAt = Number.isFinite(hours) && hours > 0 ? new Date(now + hours * 3600 * 1000).toISOString() : null;
    const record = {
      id: shortId('shr'), spaceId: space.id, cardId: cardId || null, token_hash: tokenHash,
      access, remixable: Boolean(remixable), expiresAt, revokedAt: null, useCount: 0,
      createdBy: actor.id, createdAt: new Date(now).toISOString(),
    };
    shareLinksByHash.set(tokenHash, record);
    shareLinksById.set(record.id, record);
    writeAudit(space.id, actor.id, 'share_link.created', 'share_link', record.id, { cardId, access });
    return { link: clone(record), token: rawToken, sharePath: `/s/${rawToken}` };
  }

  function revokeShareLink(rawActor, spaceId, linkId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can revoke Share links.');
    const record = shareLinksById.get(linkId);
    if (!record || record.spaceId !== space.id) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', `Share link "${linkId}" not found.`);
    record.revokedAt = nowIso();
    writeAudit(space.id, actor.id, 'share_link.revoked', 'share_link', record.id);
    return clone(record);
  }

  function lookupActiveShareLink(rawToken) {
    if (!rawToken || typeof rawToken !== 'string') throw new V3StoreError(400, 'INVALID_TOKEN', 'Share token is required.');
    const link = shareLinksByHash.get(hashToken(rawToken));
    if (!link) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    if (link.revokedAt) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expiresAt && Date.parse(link.expiresAt) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    return link;
  }

  function resolveShareToken(rawToken) {
    const link = lookupActiveShareLink(rawToken);
    const space = requireSpace(link.spaceId);
    const doc = getPublishedRevision(space).document;
    link.useCount += 1;
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    const filtered = filterDocumentForRole(doc, roleForAccess, { allowedCardId: link.cardId });
    filtered.cards = filtered.cards.filter((c) => !isOwnerOnlyPrivateCard(c));

    const reactionsByCard = {};
    const spaceRxns = reactionsBySpace.get(space.id) || [];
    for (const card of filtered.cards) {
      const counts = {};
      let total = 0;
      for (const r of spaceRxns) {
        if (r.cardId === card.id) { counts[r.emoji] = (counts[r.emoji] || 0) + 1; total += 1; }
      }
      reactionsByCard[card.id] = { cardId: card.id, recordId: null, counts, viewerEmojis: [], totalCheers: total };
    }
    const recordsByEntity = {};
    for (const entId of Object.keys(filtered.entities || {})) recordsByEntity[entId] = [];
    const queries = {};
    for (const qId of Object.keys(filtered.queries || {})) queries[qId] = { queryId: qId, value: 0, count: 0, computedAt: nowIso() };

    return {
      linkId: link.id, spaceId: space.id, name: filtered.name, icon: filtered.icon, theme: filtered.theme,
      access: link.access, remixable: link.remixable && doc.remixable !== false, cardId: link.cardId,
      cards: filtered.cards, entities: filtered.entities, queries: filtered.queries,
      space: {
        space: { id: space.id, spaceId: space.id, name: filtered.name, icon: filtered.icon, theme: filtered.theme, role: roleForAccess, hasDraft: false, cardCount: filtered.cards.length, updatedAt: space.updatedAt },
        document: { ...filtered, spaceId: space.id }, draftDocument: null, hasDraft: false, recordsByEntity,
        docsById: {}, queries, reactionsByCard, revisions: [], shareLinks: [], members: [], tasks: [],
        desk: { openCardIds: filtered.cards.slice(0, 2).map((c) => c.id), minimizedCardIds: [], activeViewMap: {}, focusedCardId: null },
      },
      shareLink: {
        id: link.id, spaceId: space.id, cardId: link.cardId, urlPath: `/s/${rawToken}`,
        access: link.access, remixable: link.remixable && doc.remixable !== false, requiresAuth: false,
        expiresAt: link.expiresAt, revokedAt: link.revokedAt, useCount: link.useCount,
      },
    };
  }

  function joinViaShareToken(rawActor, rawToken) {
    const actor = normalizeActor(rawActor);
    const link = lookupActiveShareLink(rawToken);
    const space = requireSpace(link.spaceId);
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    if (!space.members.has(actor.id)) {
      space.members.set(actor.id, { userId: actor.id, name: actor.name, role: roleForAccess, joinedAt: nowIso() });
    }
    return getSpaceDetail(actor, space.id);
  }

  function remixFromShareToken(rawActor, rawToken, { name } = {}) {
    const actor = normalizeActor(rawActor);
    const link = lookupActiveShareLink(rawToken);
    const sourceSpace = requireSpace(link.spaceId);
    const sourceDoc = getPublishedRevision(sourceSpace).document;
    if (!link.remixable || sourceDoc.remixable === false) {
      throw new V3StoreError(403, 'REMIX_DISABLED', 'This Space cannot be remixed.');
    }
    const publicCards = (sourceDoc.cards || [])
      .filter((c) => !isOwnerOnlyPrivateCard(c))
      .filter((c) => !link.cardId || c.id === link.cardId)
      .map(clone);
    const exposedEntityIds = new Set();
    const exposedQueryIds = new Set();
    for (const card of publicCards) {
      for (const entId of collectCardEntityIds(card, sourceDoc.queries)) exposedEntityIds.add(entId);
      for (const qId of collectCardQueryIds(card)) exposedQueryIds.add(qId);
    }
    const entities = {};
    for (const [entId, entDef] of Object.entries(sourceDoc.entities || {})) {
      if (exposedEntityIds.has(entId)) entities[entId] = clone(entDef);
    }
    const queries = {};
    for (const [qId, qDef] of Object.entries(sourceDoc.queries || {})) {
      if (exposedQueryIds.has(qId) || exposedEntityIds.has(qDef.entityId)) queries[qId] = clone(qDef);
    }
    const approvalRules = (sourceDoc.approvalRules || []).filter((r) => exposedEntityIds.has(r.entityId)).map(clone);
    const aiTasks = {};
    for (const [tId, tDef] of Object.entries(sourceDoc.aiTasks || {})) {
      if (!tDef.targetEntityId || exposedEntityIds.has(tDef.targetEntityId)) aiTasks[tId] = clone(tDef);
    }
    const newSpace = internalCreateSpace(actor, {
      format: 'space-mango-document', version: '3.1',
      name: String(name || `${sourceDoc.name} (Remix)`).trim(),
      icon: sourceDoc.icon, theme: sourceDoc.theme, remixable: true, entities, queries, approvalRules, aiTasks, cards: publicCards,
    });
    writeAudit(newSpace.id, actor.id, 'space.remixed', 'space', sourceSpace.id, { shareLinkId: link.id });
    return formatSpaceForActor(newSpace, actor, newSpace.members.get(actor.id));
  }

  function listShareLinks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const member = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(member.role)) return [];
    const links = [];
    for (const link of shareLinksById.values()) {
      if (link.spaceId === space.id && !link.revokedAt) {
        links.push({
          id: link.id, spaceId: link.spaceId, cardId: link.cardId, urlPath: `/s/${link.id}`,
          access: link.access, remixable: link.remixable, requiresAuth: false,
          expiresAt: link.expiresAt, revokedAt: link.revokedAt, useCount: link.useCount, createdAt: link.createdAt,
        });
      }
    }
    return links;
  }

  function listMembers(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    requireMembership(space, actor);
    return [...space.members.values()].map((m) => ({
      userId: m.userId, name: m.name, role: m.role,
      avatarInitials: String(m.name || 'U').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase(),
      joinedAt: m.joinedAt,
    }));
  }

  function addMember(rawActor, spaceId, { email = '', userId = '', name = '', role = 'member' } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (!SHAPER_ROLES.has(caller.role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can invite members.');
    const cleanRole = ['editor', 'member', 'viewer'].includes(role) ? role : 'member';
    const id = String(userId || email || '').trim();
    if (!id) throw new V3StoreError(400, 'INVALID_MEMBER', 'Member email or userId is required.');
    const existing = space.members.get(id);
    if (!existing) {
      space.members.set(id, { userId: id, name: String(name || email || id).trim(), role: cleanRole, joinedAt: nowIso() });
    } else if (existing.role !== 'owner') existing.role = cleanRole;
    writeAudit(space.id, actor.id, 'member.invited', 'member', id, { role: cleanRole });
    return listMembers(actor, spaceId);
  }

  function updateMemberRole(rawActor, spaceId, targetUserId, { role } = {}) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (caller.role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can change member roles.');
    if (!['editor', 'member', 'viewer'].includes(role)) throw new V3StoreError(400, 'INVALID_ROLE', 'Role must be editor, member, or viewer.');
    const target = space.members.get(targetUserId);
    if (!target) throw new V3StoreError(404, 'MEMBER_NOT_FOUND', 'Member not found.');
    if (target.role === 'owner') throw new V3StoreError(400, 'CANNOT_MODIFY_OWNER', 'Cannot change owner role.');
    target.role = role;
    return listMembers(actor, spaceId);
  }

  function removeMember(rawActor, spaceId, targetUserId) {
    const actor = normalizeActor(rawActor);
    const space = requireSpace(spaceId);
    const caller = requireMembership(space, actor);
    if (caller.role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can remove members.');
    if (targetUserId === actor.id) throw new V3StoreError(400, 'CANNOT_REMOVE_OWNER', 'The Space owner cannot be removed.');
    space.members.delete(targetUserId);
    return listMembers(actor, spaceId);
  }

  return {
    addReaction, listReactions, listShareLinks, createShareLink, revokeShareLink,
    resolveShareToken, remixFromShareToken, joinViaShareToken, listMembers, addMember,
    updateMemberRole, removeMember,
  };
}

export function createPostgresSpaceSharingDomain(ctx) {
  const { pool, loadSpaceWithRole, loadRevisionDoc, createSpace, getSpaceDetail, sanitizeDocumentForRemix } = ctx;

  async function addReaction(rawActor, spaceId, { cardId, recordId = null, emoji = '🥭' } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (cardId) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === cardId);
      if (card && getCardAccess(card, spaceRow.member_role) === 'none') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
    }
    const cleanEmoji = String(emoji || '🥭').trim().slice(0, 16);
    if (!cleanEmoji) {
      throw new V3StoreError(400, 'INVALID_EMOJI', 'A reaction emoji is required.');
    }
    const existingRes = await pool.query(
      `SELECT id FROM public.card_reactions
       WHERE space_id = $1 AND card_id = $2 AND COALESCE(record_id, '') = COALESCE($3, '') AND user_id = $4::uuid AND emoji = $5`,
      [spaceId, cardId, recordId, actor.uuid, cleanEmoji]
    );
    let toggled = 'added';
    if (existingRes.rows.length > 0) {
      await pool.query(
        `DELETE FROM public.card_reactions
         WHERE space_id = $1 AND card_id = $2 AND COALESCE(record_id, '') = COALESCE($3, '') AND user_id = $4::uuid AND emoji = $5`,
        [spaceId, cardId, recordId, actor.uuid, cleanEmoji]
      );
      toggled = 'removed';
    } else {
      await pool.query(
        `INSERT INTO public.card_reactions (id, space_id, card_id, record_id, user_id, emoji, created_at)
         VALUES ($1, $2, $3, $4, $5::uuid, $6, now())`,
        [shortId('rxn'), spaceId, cardId, recordId, actor.uuid, cleanEmoji]
      );
    }
    return { toggled, ...(await listReactions(actor, spaceId, cardId)) };
  }

  async function listReactions(rawActor, spaceId, cardId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (cardId) {
      const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
      const card = (pubRev?.document_json?.cards || []).find((c) => c.id === cardId);
      if (card && getCardAccess(card, spaceRow.member_role) === 'none') {
        throw new V3StoreError(403, 'FORBIDDEN', `You do not have access to Card "${cardId}".`);
      }
    }
    const { rows } = await pool.query(
      `SELECT id, card_id, record_id, user_id, emoji, created_at FROM public.card_reactions
       WHERE space_id = $1 AND ($2 = '' OR card_id = $2) ORDER BY created_at ASC`,
      [spaceId, cardId || '']
    );
    const counts = {};
    const viewerSet = new Set();
    for (const r of rows) {
      counts[r.emoji] = (counts[r.emoji] || 0) + 1;
      if (String(r.user_id).toLowerCase() === actor.uuid) viewerSet.add(r.emoji);
    }
    return {
      cardId, counts, total: rows.length,
      summary: {
        cardId, recordId: null, counts, viewerEmojis: [...viewerSet], totalCheers: rows.length,
        recentCelebration: rows.length > 0 ? `Cheered ${rows[rows.length - 1].emoji}` : null,
      },
    };
  }

  async function listShareLinks(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) return [];
    const { rows } = await pool.query(
      `SELECT id, space_id, card_id, access, remixable, requires_auth, expires_at, revoked_at, use_count, created_at
       FROM public.share_links WHERE space_id = $1 AND revoked_at IS NULL ORDER BY created_at DESC`,
      [spaceId]
    );
    return rows.map((r) => ({
      id: r.id, spaceId: r.space_id, cardId: r.card_id, urlPath: null,
      access: r.access, remixable: Boolean(r.remixable), requiresAuth: Boolean(r.requires_auth),
      expiresAt: r.expires_at, revokedAt: r.revoked_at, useCount: Number(r.use_count || 0),
      createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : String(r.created_at),
    }));
  }

  async function createShareLink(rawActor, spaceId, { cardId = null, access = 'view', remixable = true, requiresAuth = false, expiresInHours = 168 } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can create Share links.');
    // Rotate any existing active link with the same scope/permissions so duplicate links don't pile up
    await pool.query(
      `UPDATE public.share_links
       SET revoked_at = now()
       WHERE space_id = $1 AND COALESCE(card_id, '') = COALESCE($2, '') AND access = $3 AND remixable = $4 AND revoked_at IS NULL`,
      [spaceId, cardId, access, Boolean(remixable)]
    );
    const rawToken = crypto.randomBytes(24).toString('base64url');
    const tokenHash = hashToken(rawToken);
    const id = shortId('shr');
    const expiresAt = Number(expiresInHours) > 0 ? new Date(Date.now() + Number(expiresInHours) * 3600 * 1000).toISOString() : null;
    await pool.query(
      `INSERT INTO public.share_links (id, space_id, card_id, token_hash, access, remixable, requires_auth, expires_at, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid, now())`,
      [id, spaceId, cardId, tokenHash, access, Boolean(remixable), Boolean(requiresAuth), expiresAt, actor.uuid]
    );
    const link = { id, spaceId, cardId, access, remixable: Boolean(remixable), requiresAuth: Boolean(requiresAuth), expiresAt, revokedAt: null, useCount: 0, createdAt: new Date().toISOString() };
    return { link, token: rawToken, sharePath: `/s/${rawToken}` };
  }

  async function revokeShareLink(rawActor, spaceId, linkId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can revoke Share links.');
    await pool.query(`UPDATE public.share_links SET revoked_at = now() WHERE id = $1 AND space_id = $2`, [linkId, spaceId]);
    return { id: linkId, spaceId, revokedAt: new Date().toISOString() };
  }

  async function resolveShareToken(rawToken) {
    const { rows } = await pool.query(`SELECT * FROM public.share_links WHERE token_hash = $1`, [hashToken(rawToken)]);
    if (!rows.length) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    const link = rows[0];
    if (link.revoked_at) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    await pool.query(`UPDATE public.share_links SET use_count = use_count + 1 WHERE id = $1`, [link.id]);
    const spaceRes = await pool.query(`SELECT * FROM public.spaces WHERE id = $1 AND archived_at IS NULL`, [link.space_id]);
    if (!spaceRes.rows.length) throw new V3StoreError(404, 'SPACE_NOT_FOUND', 'Space not found.');
    const spaceRow = spaceRes.rows[0];
    const pubRev = await loadRevisionDoc(spaceRow.published_revision_id);
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    const filtered = filterDocumentForRole(pubRev.document_json, roleForAccess, { allowedCardId: link.card_id });
    filtered.cards = (filtered.cards || []).filter((c) => !isOwnerOnlyPrivateCard(c));

    const reactionsByCard = {};
    const { rows: rxnRows } = await pool.query(`SELECT card_id, emoji FROM public.card_reactions WHERE space_id = $1`, [link.space_id]);
    for (const card of filtered.cards) {
      const counts = {};
      let total = 0;
      for (const r of rxnRows) {
        if (r.card_id === card.id) { counts[r.emoji] = (counts[r.emoji] || 0) + 1; total += 1; }
      }
      reactionsByCard[card.id] = { cardId: card.id, recordId: null, counts, viewerEmojis: [], totalCheers: total };
    }
    const recordsByEntity = {};
    for (const entId of Object.keys(filtered.entities || {})) recordsByEntity[entId] = [];
    const queries = {};
    for (const [qId, qDef] of Object.entries(filtered.queries || {})) queries[qId] = computeQueryResult(qId, qDef, []);

    return {
      linkId: link.id, spaceId: link.space_id, name: filtered.name, icon: filtered.icon, theme: filtered.theme,
      access: link.access, remixable: Boolean(link.remixable), cardId: link.card_id,
      cards: filtered.cards, entities: filtered.entities, queries: filtered.queries,
      space: {
        space: {
          id: spaceRow.id, spaceId: spaceRow.id, name: filtered.name || spaceRow.name, icon: filtered.icon || spaceRow.icon,
          theme: filtered.theme || spaceRow.theme, role: roleForAccess, hasDraft: false, cardCount: filtered.cards.length,
          updatedAt: spaceRow.updated_at instanceof Date ? spaceRow.updated_at.toISOString() : String(spaceRow.updated_at),
        },
        document: { ...filtered, spaceId: spaceRow.id }, draftDocument: null, hasDraft: false, recordsByEntity,
        docsById: {}, queries, reactionsByCard, revisions: [], shareLinks: [], members: [], tasks: [],
        desk: { openCardIds: filtered.cards.slice(0, 2).map((c) => c.id), minimizedCardIds: [], activeViewMap: {}, focusedCardId: null },
      },
      shareLink: {
        id: link.id, spaceId: link.space_id, cardId: link.card_id, urlPath: `/s/${rawToken}`,
        access: link.access, remixable: Boolean(link.remixable), requiresAuth: Boolean(link.requires_auth),
        expiresAt: link.expires_at, revokedAt: link.revoked_at, useCount: Number(link.use_count || 0) + 1,
      },
    };
  }

  async function remixFromShareToken(rawActor, rawToken, { name } = {}) {
    const actor = normalizeActor(rawActor);
    const resolved = await resolveShareToken(rawToken);
    if (!resolved.remixable) throw new V3StoreError(403, 'REMIX_DISABLED', 'This Space cannot be remixed.');
    const sanitized = sanitizeDocumentForRemix({
      format: 'space-mango-document', version: '3.5', spaceId: shortId('spc'),
      name: name || `${resolved.name} (Remix)`, icon: resolved.icon, theme: resolved.theme,
      remixable: true, entities: resolved.entities, queries: resolved.queries, cards: resolved.cards,
    });
    return createSpace(actor, { ...sanitized, name: name || `${resolved.name} (Remix)` });
  }

  async function listMembers(rawActor, spaceId) {
    const actor = normalizeActor(rawActor);
    await loadSpaceWithRole(actor, spaceId);
    const { rows } = await pool.query(`SELECT user_id, role, joined_at FROM public.space_members WHERE space_id = $1 ORDER BY joined_at ASC`, [spaceId]);
    return rows.map((r) => {
      const isSelf = String(r.user_id).toLowerCase() === actor.uuid;
      const label = isSelf ? actor.name : `Member ${String(r.user_id).slice(0, 6)}`;
      return {
        userId: r.user_id, name: label, role: r.role, avatarInitials: label.slice(0, 2).toUpperCase(),
        joinedAt: r.joined_at instanceof Date ? r.joined_at.toISOString() : String(r.joined_at),
      };
    });
  }

  async function addMember(rawActor, spaceId, { email = '', userId = '', role = 'member' } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (!SHAPER_ROLES.has(spaceRow.member_role)) throw new V3StoreError(403, 'FORBIDDEN', 'Only owners or editors can invite members.');
    const cleanRole = ['editor', 'member', 'viewer'].includes(role) ? role : 'member';
    let targetUuid = userId ? actorToUuid(userId) : '';
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!targetUuid && cleanEmail) {
      try {
        const res = await pool.query(`SELECT id FROM auth.users WHERE lower(email) = $1 LIMIT 1`, [cleanEmail]);
        if (res.rows[0]?.id) targetUuid = String(res.rows[0].id).toLowerCase();
      } catch { /* fallback */ }
      if (!targetUuid) targetUuid = actorToUuid(cleanEmail);
    }
    if (!targetUuid) throw new V3StoreError(400, 'INVALID_MEMBER', 'Member email or userId is required.');
    await pool.query(
      `INSERT INTO public.space_members (space_id, user_id, role, invited_by, joined_at)
       VALUES ($1, $2::uuid, $3, $4::uuid, now())
       ON CONFLICT (space_id, user_id) DO UPDATE SET role = CASE WHEN public.space_members.role = 'owner' THEN 'owner' ELSE EXCLUDED.role END`,
      [spaceId, targetUuid, cleanRole, actor.uuid]
    );
    await pool.query(
      `INSERT INTO public.audit_logs (id, tenant_id, space_id, actor_user_id, action, target_type, target_id, metadata_json)
       VALUES ($1, $2, $3, $4::uuid, 'member.invited', 'member', $5, $6::jsonb)`,
      [shortId('aud'), spaceRow.tenant_id, spaceId, actor.uuid, targetUuid, JSON.stringify({ role: cleanRole, email: cleanEmail || undefined })]
    );
    return listMembers(actor, spaceId);
  }

  async function updateMemberRole(rawActor, spaceId, targetUserId, { role } = {}) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (spaceRow.member_role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can change member roles.');
    if (!['editor', 'member', 'viewer'].includes(role)) throw new V3StoreError(400, 'INVALID_ROLE', 'Role must be editor, member, or viewer.');
    await pool.query(`UPDATE public.space_members SET role = $3 WHERE space_id = $1 AND user_id = $2::uuid AND role <> 'owner'`, [spaceId, actorToUuid(targetUserId), role]);
    return listMembers(actor, spaceId);
  }

  async function removeMember(rawActor, spaceId, targetUserId) {
    const actor = normalizeActor(rawActor);
    const spaceRow = await loadSpaceWithRole(actor, spaceId);
    if (spaceRow.member_role !== 'owner') throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner can remove members.');
    const targetUuid = actorToUuid(targetUserId);
    if (targetUuid === actor.uuid) throw new V3StoreError(400, 'CANNOT_REMOVE_OWNER', 'The Space owner cannot be removed.');
    await pool.query(`DELETE FROM public.space_members WHERE space_id = $1 AND user_id = $2::uuid AND role <> 'owner'`, [spaceId, targetUuid]);
    return listMembers(actor, spaceId);
  }

  async function joinViaShareToken(rawActor, rawToken) {
    const actor = normalizeActor(rawActor);
    const { rows } = await pool.query(`SELECT * FROM public.share_links WHERE token_hash = $1`, [hashToken(rawToken)]);
    if (!rows.length) throw new V3StoreError(404, 'SHARE_LINK_NOT_FOUND', 'Share link not found.');
    const link = rows[0];
    if (link.revoked_at) throw new V3StoreError(403, 'SHARE_LINK_REVOKED', 'This Share link has been revoked.');
    if (link.expires_at && Date.parse(link.expires_at) <= Date.now()) throw new V3StoreError(403, 'SHARE_LINK_EXPIRED', 'This Share link has expired.');
    const roleForAccess = link.access === 'shape' ? 'editor' : link.access === 'use' ? 'member' : 'viewer';
    await pool.query(
      `INSERT INTO public.space_members (space_id, user_id, role, invited_by, joined_at)
       VALUES ($1, $2::uuid, $3, $4::uuid, now()) ON CONFLICT (space_id, user_id) DO NOTHING`,
      [link.space_id, actor.uuid, roleForAccess, link.created_by]
    );
    return getSpaceDetail(actor, link.space_id);
  }

  return {
    addReaction, listReactions, listShareLinks, createShareLink, revokeShareLink,
    resolveShareToken, remixFromShareToken, listMembers, addMember, updateMemberRole,
    removeMember, joinViaShareToken,
  };
}
