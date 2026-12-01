import {
  SHAPER_ROLES,
  VALID_ROLES,
  V3StoreError,
  buildDefaultDocument,
  clone,
  filterDocumentForRole,
  normalizeActor,
  nowIso,
  resolveDynamicToken,
  shortId,
} from './store/shared.js';
import { buildSeedGroceryDocument, buildSeedHealthDocument } from './store/seed.js';
import { createMemorySpacesDomain } from './store/spaces.js';
import { createMemoryRecordsDomain } from './store/records.js';
import { createMemoryDocsDomain } from './store/docs.js';
import { createMemoryNebulaDomain } from './store/nebula.js';
import { createMemoryJobsDomain } from './store/jobs.js';
import { createMemoryPollsDomain } from './store/polls.js';
import { createMemoryPinsDomain } from './store/pins.js';
import { createMemoryRelationsDomain } from './store/relations.js';
import { createMemoryAttachmentsDomain } from './store/attachments.js';
import { createMemoryRecurrenceDomain } from './store/recurrence.js';
import { createMemoryActivityDomain } from './store/activity.js';
import { createMemorySpacedReviewDomain } from './store/spaced-review.js';
import { createMemoryTimeTrackingDomain } from './store/time-tracking.js';
import { createMemoryRuntimeDomain } from './store/runtime.js';

export { V3StoreError };

export function createV3SpaceStore({ seedSamples = true } = {}) {
  const spaces = new Map();
  const recordsBySpace = new Map();
  const reactionsBySpace = new Map();
  const deskStateByKey = new Map();
  const shareLinksByHash = new Map();
  const shareLinksById = new Map();
  const tasksById = new Map();
  const idempotencyResults = new Map();
  const threadsById = new Map();
  const docsBySpace = new Map();
  const memoryEpisodesById = new Map();
  const memoryEdgesById = new Map();
  const homePinsByUser = new Map();
  const pollsBySpace = new Map();
  const auditLogs = [];

  function writeAudit(spaceId, actorUserId, action, targetType, targetId, metadata = {}) {
    auditLogs.push({
      id: shortId('aud'),
      spaceId,
      actorUserId,
      action,
      targetType,
      targetId,
      metadata: clone(metadata),
      createdAt: nowIso(),
    });
  }

  function requireSpace(spaceId) {
    const space = spaces.get(spaceId);
    if (!space || space.archivedAt) {
      throw new V3StoreError(404, 'SPACE_NOT_FOUND', `Space "${spaceId}" not found.`);
    }
    return space;
  }

  function requireMembership(space, actor) {
    const member = space.members.get(actor.id);
    if (!member) {
      throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this Space.');
    }
    return member;
  }

  function getPublishedRevision(space) {
    const rev = space.revisions.find((r) => r.id === space.publishedRevisionId);
    if (!rev) throw new V3StoreError(500, 'MISSING_PUBLISHED_REVISION', 'Published revision is missing.');
    return rev;
  }

  function getDraftRevision(space) {
    return space.draftRevisionId ? (space.revisions.find((r) => r.id === space.draftRevisionId) || null) : null;
  }

  function mergeAdditiveEntities(baseEntities, nextEntities) {
    const merged = clone(baseEntities || {});
    for (const [entityId, nextEntity] of Object.entries(nextEntities || {})) {
      if (!merged[entityId]) merged[entityId] = clone(nextEntity);
      else {
        merged[entityId] = {
          ...clone(nextEntity),
          fields: { ...clone(merged[entityId].fields || {}), ...clone(nextEntity.fields || {}) },
        };
      }
    }
    return merged;
  }

  function getOrCreateDeskState(userId, spaceId, visibleCards) {
    const key = `${userId}:${spaceId}`;
    const existing = deskStateByKey.get(key);
    const visibleIds = new Set(visibleCards.map((c) => c.id));
    if (existing) {
      return {
        userId,
        spaceId,
        openCardIds: existing.openCardIds.filter((id) => visibleIds.has(id)),
        minimizedCardIds: Array.isArray(existing.minimizedCardIds) ? existing.minimizedCardIds.filter((id) => visibleIds.has(id)) : [],
        activeViewMap: clone(existing.activeViewMap),
        updatedAt: existing.updatedAt,
      };
    }
    const defaultViews = {};
    for (const c of visibleCards) if (c.defaultViewId) defaultViews[c.id] = c.defaultViewId;
    return {
      userId,
      spaceId,
      openCardIds: visibleCards.map((c) => c.id),
      minimizedCardIds: [],
      activeViewMap: defaultViews,
      updatedAt: null,
    };
  }

  function formatSpaceForActor(space, actor, member, { includeDraft = false } = {}) {
    const publishedRev = getPublishedRevision(space);
    const filtered = filterDocumentForRole(publishedRev.document, member.role);
    const canShape = SHAPER_ROLES.has(member.role);
    const draftRev = canShape ? getDraftRevision(space) : null;
    const deskState = getOrCreateDeskState(actor.id, space.id, filtered.cards);
    const result = {
      ...filtered,
      role: member.role,
      revisionId: publishedRev.id,
      revisionNumber: publishedRev.revisionNumber,
      publishedRevisionId: space.publishedRevisionId,
      draftRevisionId: canShape ? space.draftRevisionId : null,
      hasDraft: Boolean(space.draftRevisionId),
      deskState,
      createdBy: space.createdBy,
      updatedAt: space.updatedAt,
    };
    if (includeDraft && canShape && draftRev) {
      result.draftRevision = {
        id: draftRev.id,
        revisionNumber: draftRev.revisionNumber,
        status: draftRev.status,
        document: filterDocumentForRole(draftRev.document, member.role),
      };
    }
    return result;
  }

  function internalCreateSpace(actor, docInput, extraMembers = []) {
    const now = nowIso();
    const spaceId = docInput?.spaceId && !spaces.has(docInput.spaceId) ? String(docInput.spaceId) : shortId('spc');
    const doc = buildDefaultDocument(docInput, spaceId);
    if (doc && typeof doc === 'object') delete doc.seedRecords;

    const rev1 = { id: 'rev_1', spaceId, revisionNumber: 1, status: 'published', document: doc, createdBy: actor.id, createdAt: now, publishedAt: now };
    const members = new Map();
    members.set(actor.id, { userId: actor.id, name: actor.name, role: 'owner', invitedBy: null, joinedAt: now });
    for (const m of extraMembers) {
      const mActor = normalizeActor({ id: m.userId, name: m.name });
      members.set(mActor.id, { userId: mActor.id, name: mActor.name, role: VALID_ROLES.has(m.role) ? m.role : 'member', invitedBy: actor.id, joinedAt: now });
    }

    const space = {
      id: spaceId, name: doc.name, icon: doc.icon, theme: doc.theme,
      publishedRevisionId: rev1.id, draftRevisionId: null, archivedAt: null,
      createdBy: actor.id, updatedAt: now, members, revisions: [rev1], nextRevisionNumber: 2, entities: clone(doc.entities),
    };
    spaces.set(spaceId, space);
    recordsBySpace.set(spaceId, new Map());
    reactionsBySpace.set(spaceId, []);
    writeAudit(spaceId, actor.id, 'space.created', 'space', spaceId, { revisionId: rev1.id });
    return space;
  }

  function insertCommittedRecord(space, entityId, normalizedValues, { createdBy, createdById, updatedBy, updatedById }) {
    const now = nowIso();
    const record = {
      id: shortId('rec'), spaceId: space.id, entityId, values: clone(normalizedValues), retained_values: {},
      record_version: 1, archived: false, created_by: createdBy, created_by_id: createdById,
      updated_by: updatedBy, updated_by_id: updatedById, created_at: now, updated_at: now,
    };
    const spaceRecords = recordsBySpace.get(space.id);
    if (!spaceRecords.has(entityId)) spaceRecords.set(entityId, new Map());
    spaceRecords.get(entityId).set(record.id, record);
    return record;
  }

  if (seedSamples) {
    const john = normalizeActor('usr_john');
    const grocery = internalCreateSpace(john, buildSeedGroceryDocument(), [
      { userId: 'usr_ravi', name: 'Ravi', role: 'member' },
      { userId: 'usr_rahul', name: 'Rahul', role: 'editor' },
    ]);
    insertCommittedRecord(grocery, 'ent_inventory', { fld_item_name: 'Alphonso Mangoes', fld_category: 'Produce', fld_qty: 24, fld_expiry: resolveDynamicToken('$today+2d') }, { createdBy: 'John', createdById: 'usr_john', updatedBy: 'John', updatedById: 'usr_john' });
    insertCommittedRecord(grocery, 'ent_inventory', { fld_item_name: 'Whole Milk 1L', fld_category: 'Dairy', fld_qty: 12, fld_expiry: resolveDynamicToken('$today+10d') }, { createdBy: 'Ravi', createdById: 'usr_ravi', updatedBy: 'Ravi', updatedById: 'usr_ravi' });
    insertCommittedRecord(grocery, 'ent_orders', { fld_supplier: 'Fresh Valley Farms', fld_amount: 250 }, { createdBy: 'John', createdById: 'usr_john', updatedBy: 'John', updatedById: 'usr_john' });

    const health = internalCreateSpace(john, buildSeedHealthDocument());
    insertCommittedRecord(health, 'ent_meals', { fld_meal_name: 'Mango Chia Bowl', fld_calories: 380, fld_meal_date: resolveDynamicToken('$today') }, { createdBy: 'John', createdById: 'usr_john', updatedBy: 'John', updatedById: 'usr_john' });
  }

  const sharedCtx = {
    spaces, recordsBySpace, reactionsBySpace, deskStateByKey, shareLinksByHash, shareLinksById,
    tasksById, idempotencyResults, threadsById, docsBySpace, memoryEpisodesById, memoryEdgesById,
    homePinsByUser, pollsBySpace, auditLogs,
    writeAudit, requireSpace, requireMembership, getPublishedRevision, getDraftRevision,
    mergeAdditiveEntities, getOrCreateDeskState, formatSpaceForActor, internalCreateSpace, insertCommittedRecord,
  };

  let spacesDomain, recordsDomain, jobsDomain;
  sharedCtx.getRecordsDomain = () => recordsDomain;
  sharedCtx.getJobsDomain = () => jobsDomain;
  sharedCtx.getSharingDomain = () => spacesDomain._sharing;

  recordsDomain = createMemoryRecordsDomain(sharedCtx);
  sharedCtx.executeRecordCreate = recordsDomain.executeRecordCreate;
  sharedCtx.executeRecordUpdate = recordsDomain.executeRecordUpdate;

  jobsDomain = createMemoryJobsDomain(sharedCtx);
  spacesDomain = createMemorySpacesDomain(sharedCtx);
  const docsDomain = createMemoryDocsDomain(sharedCtx);
  const nebulaDomain = createMemoryNebulaDomain(sharedCtx);
  const pollsDomain = createMemoryPollsDomain(sharedCtx);
  const pinsDomain = createMemoryPinsDomain(sharedCtx);
  const relationsDomain = createMemoryRelationsDomain(sharedCtx);
  sharedCtx.getRelationsDomain = () => relationsDomain;
  const attachmentsDomain = createMemoryAttachmentsDomain(sharedCtx);
  const recurrenceDomain = createMemoryRecurrenceDomain(sharedCtx);
  const activityDomain = createMemoryActivityDomain(sharedCtx);
  const spacedReviewDomain = createMemorySpacedReviewDomain(sharedCtx);
  const timeTrackingDomain = createMemoryTimeTrackingDomain(sharedCtx);
  const runtimeDomain = createMemoryRuntimeDomain(sharedCtx);

  return {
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
    _inspectShareLinkHash(linkId) {
      const link = shareLinksById.get(linkId);
      return link ? { id: link.id, token_hash: link.token_hash, hasRawToken: 'token' in link } : null;
    },
    _setSpaceArchivedMem(rawActor, spaceId, closed) {
      const actor = normalizeActor(rawActor);
      const space = spaces.get(spaceId);
      if (!space) {
        throw new V3StoreError(404, 'SPACE_NOT_FOUND', `Space "${spaceId}" not found.`);
      }
      const member = space.members.get(actor.id);
      if (!member || member.role !== 'owner') {
        throw new V3StoreError(403, 'FORBIDDEN', 'Only the Space owner may close or reopen this Space.');
      }
      space.archivedAt = closed ? nowIso() : null;
      space.updatedAt = nowIso();
      writeAudit(spaceId, actor.id, closed ? 'space.closed' : 'space.reopened', 'space', spaceId, { dataRetained: true });
      return {
        spaceId,
        title: space.name,
        name: space.name,
        status: closed ? 'closed' : 'active',
        archivedAt: space.archivedAt,
        dataRetained: true,
      };
    },
  };
}
