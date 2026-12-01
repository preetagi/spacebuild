import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { remapLinksForRemix } from '../modules/v3/store/relations.js';

const VALID_PNG_BASE64 = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]).toString('base64');

function createTestStoreWithSpace() {
  const store = createV3SpaceStore({ seedSamples: false });
  const owner = { id: 'usr_owner', name: 'Owner' };
  const member = { id: 'usr_member', name: 'Member' };
  const viewer = { id: 'usr_viewer', name: 'Viewer' };
  const outsider = { id: 'usr_outsider', name: 'Outsider' };

  const created = store.createSpace(owner, {
    name: 'Project Hub',
    entities: {
      ent_projects: {
        slug: 'projects',
        label: 'Projects',
        fields: {
          title: { slug: 'title', label: 'Title', type: 'string', required: true },
        },
      },
      ent_tasks: {
        slug: 'tasks',
        label: 'Tasks',
        fields: {
          title: { slug: 'title', label: 'Title', type: 'string', required: true },
          project: { slug: 'project', label: 'Project', type: 'relation', relationTargetEntityId: 'ent_projects', relationCardinality: 'one' },
          startDate: { slug: 'startDate', label: 'Start Date', type: 'date' },
          endDate: { slug: 'endDate', label: 'End Date', type: 'date' },
          dependsOn: { slug: 'dependsOn', label: 'Depends On', type: 'relation', relationTargetEntityId: 'ent_tasks', relationCardinality: 'many' },
        },
      },
    },
    members: [
      { userId: member.id, name: member.name, role: 'member' },
      { userId: viewer.id, name: viewer.name, role: 'viewer' },
    ],
    cards: [
      {
        id: 'card_main',
        title: 'Main',
        entityId: 'ent_tasks',
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        views: [
          {
            id: 'view_1',
            label: 'Tasks',
            blocks: [
              { id: 'blk_1', type: 'table', props: { entityId: 'ent_tasks' } },
              { id: 'blk_2', type: 'table', props: { entityId: 'ent_projects' } },
            ],
          },
        ],
      },
    ],
  });

  const spaceId = created.spaceId;
  return { store, spaceId, owner, member, viewer, outsider };
}

describe('Ticket #7 — Related records & typed links', () => {
  it('enforces one-to-many cardinality, ACL checks, delete cleanup, and remix remapping', async () => {
    const { store, spaceId, owner, member, viewer, outsider } = createTestStoreWithSpace();
    const p1 = store.createRecord(owner, spaceId, 'ent_projects', { title: 'Apollo' }).record;
    const p2 = store.createRecord(owner, spaceId, 'ent_projects', { title: 'Gemini' }).record;
    const t1 = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Build launchpad' }).record;

    // Viewer cannot link
    await assert.rejects(
      () => store.createRecordLink(viewer, spaceId, { sourceRecordId: t1.id, fieldId: 'project', targetRecordId: p1.id }),
      (err) => err.status === 403
    );

    // Outsider cannot read links
    await assert.rejects(
      () => store.listRecordLinks(outsider, spaceId, { sourceRecordId: t1.id }),
      (err) => err.status === 403
    );

    // Cardinality = one replaces prior link cleanly
    const l1 = await store.createRecordLink(member, spaceId, { sourceRecordId: t1.id, fieldId: 'project', targetRecordId: p1.id });
    assert.equal(l1.link.targetRecordId, p1.id);

    const l2 = await store.createRecordLink(member, spaceId, { sourceRecordId: t1.id, fieldId: 'project', targetRecordId: p2.id });
    assert.equal(l2.link.targetRecordId, p2.id);

    const listed = await store.listRecordLinks(viewer, spaceId, { sourceRecordId: t1.id });
    assert.equal(listed.links.length, 1);
    assert.equal(listed.links[0].targetRecordId, p2.id);

    // Remix remapping never leaks source Space record IDs
    const remapped = remapLinksForRemix(listed.links, new Map([[t1.id, 'rec_new_t1'], [p2.id, 'rec_new_p2']]), 'spc_remix');
    assert.equal(remapped.length, 1);
    assert.equal(remapped[0].spaceId, 'spc_remix');
    assert.equal(remapped[0].sourceRecordId, 'rec_new_t1');
    assert.equal(remapped[0].targetRecordId, 'rec_new_p2');

    // Deleting target record cleans up links
    store.deleteRecord(owner, spaceId, 'ent_projects', p2.id);
    const afterDelete = await store.listRecordLinks(owner, spaceId, { sourceRecordId: t1.id });
    assert.equal(afterDelete.links.length, 0);
  });
});

describe('Ticket #8 — Private record attachments & signed read links', () => {
  it('blocks SVG/HTML/JS smuggling, enforces magic bytes, and verifies short-lived HMAC signed URLs', async () => {
    const { store, spaceId, owner, viewer, outsider } = createTestStoreWithSpace();
    const task = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Attach invoice' }).record;

    // Blocks SVG active content
    await assert.rejects(
      () => store.uploadRecordAttachment(owner, spaceId, {
        recordId: task.id,
        filename: 'evil.svg',
        mimeType: 'image/svg+xml',
        contentBase64: Buffer.from('<svg onload=alert(1)></svg>').toString('base64'),
      }),
      (err) => err.code === 'UNSUPPORTED_ATTACHMENT_TYPE'
    );

    // Blocks HTML smuggled as text/plain
    await assert.rejects(
      () => store.uploadRecordAttachment(owner, spaceId, {
        recordId: task.id,
        filename: 'sneaky.txt',
        mimeType: 'text/plain',
        contentBase64: Buffer.from('<!DOCTYPE html><script>alert(1)</script>').toString('base64'),
      }),
      (err) => err.code === 'ACTIVE_CONTENT_BLOCKED'
    );

    // Blocks spoofed PNG magic bytes
    await assert.rejects(
      () => store.uploadRecordAttachment(owner, spaceId, {
        recordId: task.id,
        filename: 'fake.png',
        mimeType: 'image/png',
        contentBase64: Buffer.from('not a png').toString('base64'),
      }),
      (err) => err.code === 'INVALID_FILE_SIGNATURE'
    );

    // Viewer cannot upload
    await assert.rejects(
      () => store.uploadRecordAttachment(viewer, spaceId, {
        recordId: task.id,
        filename: 'ok.png',
        mimeType: 'image/png',
        contentBase64: VALID_PNG_BASE64,
      }),
      (err) => err.status === 403
    );

    // Owner uploads valid PNG
    const uploaded = await store.uploadRecordAttachment(owner, spaceId, {
      recordId: task.id,
      filename: 'receipt.png',
      mimeType: 'image/png',
      contentBase64: VALID_PNG_BASE64,
    });
    assert.equal(uploaded.attachment.isInlinePreviewable, true);

    const signed = await store.getAttachmentSignedUrl(viewer, spaceId, uploaded.attachment.id, { ttlSeconds: 60 });
    const bytes = await store.resolveSignedAttachmentRead(viewer, signed.token);
    assert.equal(bytes.mimeType, 'image/png');

    // Tampered token fails closed
    await assert.rejects(
      () => store.resolveSignedAttachmentRead(viewer, `${signed.token}tampered`),
      (err) => err.status === 403
    );

    // Expired token fails closed
    await assert.rejects(
      () => store.resolveSignedAttachmentRead(viewer, signed.token, { nowMs: Date.now() + 120_000 }),
      (err) => err.code === 'ATTACHMENT_TOKEN_EXPIRED'
    );

    // Different actor/outsider cannot reuse signed token
    await assert.rejects(
      () => store.resolveSignedAttachmentRead(outsider, signed.token),
      (err) => err.status === 403
    );
  });
});

describe('Ticket #9 — Dependency timeline cycle & date-range validation', () => {
  it('rejects self-loops, multi-hop cycles, and inverted start/end dates on write', () => {
    const { store, spaceId, owner } = createTestStoreWithSpace();

    // Rejects end date before start date
    assert.throws(
      () => store.createRecord(owner, spaceId, 'ent_tasks', {
        title: 'Bad dates',
        startDate: '2026-05-10',
        endDate: '2026-05-05',
      }),
      (err) => err.code === 'INVALID_DATE_RANGE'
    );

    const a = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Task A', startDate: '2026-05-01', endDate: '2026-05-03' }).record;
    const b = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Task B', startDate: '2026-05-04', endDate: '2026-05-06', dependsOn: [a.id] }).record;
    const c = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Task C', startDate: '2026-05-07', endDate: '2026-05-09', dependsOn: [b.id] }).record;

    // Self-loop rejected
    assert.throws(
      () => store.updateRecord(owner, spaceId, 'ent_tasks', a.id, { dependsOn: [a.id] }),
      (err) => err.code === 'CYCLIC_DEPENDENCY'
    );

    // Multi-hop cycle A -> C -> B -> A rejected
    assert.throws(
      () => store.updateRecord(owner, spaceId, 'ent_tasks', a.id, { dependsOn: [c.id] }),
      (err) => err.code === 'CYCLIC_DEPENDENCY'
    );
  });
});

describe('Ticket #13 — Record activity feed & append-only comments', () => {
  it('supports keyset pagination, actor attribution, viewer denial, and moderation visibility', async () => {
    const { store, spaceId, owner, member, viewer } = createTestStoreWithSpace();
    const task = store.createRecord(owner, spaceId, 'ent_tasks', { title: 'Review specs' }).record;

    await assert.rejects(
      () => store.addRecordComment(viewer, spaceId, task.id, { body: 'Viewer cannot comment' }),
      (err) => err.status === 403
    );

    const c1 = await store.addRecordComment(member, spaceId, task.id, { body: 'First note' });
    await store.addRecordComment(owner, spaceId, task.id, { body: 'Second note' });

    const page1 = await store.listRecordActivity(viewer, spaceId, task.id, { limit: 2 });
    assert.equal(page1.items.length, 2);
    assert.ok(page1.nextCursor);

    const page2 = await store.listRecordActivity(viewer, spaceId, task.id, { limit: 2, cursor: page1.nextCursor });
    assert.ok(page2.items.length >= 1);

    // Owner hides comment -> hidden from viewer, still visible to owner/editor
    await store.moderateRecordComment(owner, spaceId, c1.comment.id, { moderationStatus: 'hidden' });
    const viewerFeed = await store.listRecordActivity(viewer, spaceId, task.id, { limit: 20 });
    assert.equal(viewerFeed.items.some((i) => i.id === c1.comment.id), false);
    const ownerFeed = await store.listRecordActivity(owner, spaceId, task.id, { limit: 20 });
    assert.equal(ownerFeed.items.some((i) => i.id === c1.comment.id), true);
  });
});
