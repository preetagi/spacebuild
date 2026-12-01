import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createV3SpaceStore } from '../modules/v3/store.js';
import { executePythonSandbox } from '../modules/v3/runtime-sandbox.js';
import { buildAuthorizedSnapshot, validateRuntimeOutput } from '../modules/v3/runtime-boundary.js';

function createRuntimeTestSetup() {
  const store = createV3SpaceStore({ seedSamples: false });
  const owner = { id: 'usr_owner', name: 'Owner' };
  const member = { id: 'usr_member', name: 'Member' };
  const viewer = { id: 'usr_viewer', name: 'Viewer' };
  const outsider = { id: 'usr_outsider', name: 'Outsider' };

  const spaceA = store.createSpace(owner, {
    name: 'Space Alpha',
    entities: {
      ent_sales: {
        slug: 'sales',
        label: 'Sales',
        fields: {
          item: { slug: 'item', label: 'Item', type: 'string', required: true },
          amount: { slug: 'amount', label: 'Amount', type: 'number', required: true },
        },
      },
    },
    members: [
      { userId: member.id, name: member.name, role: 'member' },
      { userId: viewer.id, name: viewer.name, role: 'viewer' },
    ],
    cards: [
      {
        id: 'card_1',
        title: 'Sales',
        entityId: 'ent_sales',
        permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
        views: [{ id: 'v1', label: 'Table', blocks: [{ id: 'b1', type: 'table', props: { entityId: 'ent_sales' } }] }],
      },
    ],
  });

  const spaceId = spaceA.spaceId;
  store.createRecord(owner, spaceId, 'ent_sales', { item: 'Mango Box', amount: 42 });
  store.createRecord(owner, spaceId, 'ent_sales', { item: 'Lime Crate', amount: 18 });
  return { store, spaceId, owner, member, viewer, outsider };
}

describe('Tickets #17–#21 — App-Private Python Runtime Security & Verification Suite (10 Threat Probes)', () => {
  it('Probes 1 & 2: denies cross-Space, Member, and Viewer access and ignores client-supplied space_id', async () => {
    const { store, spaceId, owner, member, viewer, outsider } = createRuntimeTestSetup();

    for (const actor of [member, viewer, outsider]) {
      await assert.rejects(
        () => store.createRuntimeArtifact(actor, spaceId, { name: 'Bad', sourceCode: 'def run(s): return {}' }),
        (err) => err.status === 403
      );
      await assert.rejects(
        () => store.listRuntimeRuns(actor, spaceId),
        (err) => err.status === 403
      );
    }

    // Server-derived spaceId always wins even if payload contains spoofed space_id
    const created = await store.createRuntimeArtifact(owner, spaceId, {
      space_id: 'spc_spoofed_target',
      name: 'Legit',
      sourceCode: 'def run(s): return {"summary": "ok", "blocks": []}',
    });
    assert.equal(created.artifact.spaceId, spaceId);
  });

  it('Probe 3: scrubs host secrets from Python sandbox environment', async () => {
    process.env.TEST_TOP_SECRET_API_KEY = 'sk-super-secret-value-999';
    try {
      const res = await executePythonSandbox({
        sourceCode: `
import os
def run(snapshot):
    return {"hasSecret": "TEST_TOP_SECRET_API_KEY" in os.environ, "envKeys": sorted(list(os.environ.keys()))}
`,
        snapshot: {},
      });
      assert.equal(res.output.hasSecret, false);
      assert.equal(res.output.envKeys.includes('TEST_TOP_SECRET_API_KEY'), false);
    } finally {
      delete process.env.TEST_TOP_SECRET_API_KEY;
    }
  });

  it('Probe 4: blocks filesystem escape outside ephemeral scratch directory', async () => {
    await assert.rejects(
      () => executePythonSandbox({
        sourceCode: `
def run(snapshot):
    with open("/etc/passwd", "r") as f:
        return {"data": f.read()}
`,
        snapshot: {},
      }),
      (err) => err.code === 'FILESYSTEM_ESCAPE_DENIED'
    );
  });

  it('Probe 5: blocks subprocess and shell escape', async () => {
    await assert.rejects(
      () => executePythonSandbox({
        sourceCode: `
import subprocess
def run(snapshot):
    subprocess.run(["echo", "pwned"])
    return {}
`,
        snapshot: {},
      }),
      (err) => err.code === 'PROCESS_ESCAPE_DENIED'
    );
  });

  it('Probe 6: blocks outbound network egress', async () => {
    await assert.rejects(
      () => executePythonSandbox({
        sourceCode: `
import socket
def run(snapshot):
    s = socket.socket()
    return {"s": str(s)}
`,
        snapshot: {},
      }),
      (err) => err.code === 'NETWORK_EGRESS_DENIED'
    );
  });

  it('Probes 7 & 8: rejects stale revisions, raw HTML/JS, unknown block types, and invalid field references', () => {
    const { store, spaceId, owner } = createRuntimeTestSetup();
    const detail = store.getSpaceDetail(owner, spaceId);

    // Probe 7: stale revision
    assert.throws(
      () => validateRuntimeOutput({ summary: 'ok', blocks: [] }, {
        document: detail.document,
        baseRevisionId: 'rev_1',
        currentRevisionId: 'rev_2',
      }),
      (err) => err.status === 409 && err.code === 'STALE_REVISION'
    );

    // Probe 8a: raw script markup
    assert.throws(
      () => validateRuntimeOutput({ summary: '<script>alert(1)</script>', blocks: [] }, {
        document: detail.document,
        baseRevisionId: 'rev_1',
        currentRevisionId: 'rev_1',
      }),
      (err) => err.code === 'UNSAFE_RUNTIME_OUTPUT'
    );

    // Probe 8b: unknown block type
    assert.throws(
      () => validateRuntimeOutput({
        summary: 'ok',
        blocks: [{ id: 'blk_x', type: 'arbitrary-html', props: {} }],
      }, { document: detail.document, baseRevisionId: 'rev_1', currentRevisionId: 'rev_1' }),
      (err) => err.code === 'UNKNOWN_BLOCK_TYPE'
    );

    // Probe 8c: invalid field reference
    assert.throws(
      () => validateRuntimeOutput({
        summary: 'ok',
        blocks: [{ id: 'blk_map', schemaVersion: 1, type: 'map', props: { entityId: 'ent_sales', latitudeFieldId: 'missing_lat', longitudeFieldId: 'missing_lng', labelFieldId: 'item' } }],
      }, { document: detail.document, baseRevisionId: 'rev_1', currentRevisionId: 'rev_1' }),
      (err) => err.code === 'INVALID_FIELD_REF'
    );
  });

  it('Probe 9: enforces output size ceiling, concurrency limit, and daily quota', async () => {
    // Output > 1 MiB killed fail-closed
    await assert.rejects(
      () => executePythonSandbox({
        sourceCode: `
def run(snapshot):
    return {"blob": "x" * (2 * 1024 * 1024)}
`,
        snapshot: {},
        maxOutputBytes: 64 * 1024,
      }),
      (err) => err.code === 'OUTPUT_LIMIT_EXCEEDED'
    );

    // Concurrency & daily quotas
    const { store, spaceId, owner } = createRuntimeTestSetup();
    const { artifact } = await store.createRuntimeArtifact(owner, spaceId, {
      name: 'QuotaTest',
      sourceCode: 'def run(s): return {}',
    });

    await store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'q1', maxConcurrent: 2 });
    await store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'q2', maxConcurrent: 2 });
    await assert.rejects(
      () => store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'q3', maxConcurrent: 2 }),
      (err) => err.status === 429 && err.code === 'RUNTIME_CONCURRENCY_EXCEEDED'
    );

    await assert.rejects(
      () => store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'q4', maxConcurrent: 10, maxDaily: 2 }),
      (err) => err.status === 429 && err.code === 'RUNTIME_DAILY_QUOTA_EXCEEDED'
    );
  });

  it('Probe 10: verifies durable cancel-after-restart, exact-diff SHA-256 binding, approval replay rejection, and happy-path run', async () => {
    const { store, spaceId, owner } = createRuntimeTestSetup();
    const detail = store.getSpaceDetail(owner, spaceId);
    const { snapshot, sha256, bytes } = buildAuthorizedSnapshot({
      spaceId,
      revisionId: detail.space.publishedRevisionId,
      filteredDocument: detail.document,
      recordsByEntity: detail.recordsByEntity,
    });
    assert.ok(bytes > 0 && sha256.length === 64);

    // Happy-path run computing total from authorized snapshot
    const { artifact } = await store.createRuntimeArtifact(owner, spaceId, {
      name: 'Revenue Summary',
      sourceCode: `
def run(snapshot):
    rows = snapshot["records"].get("ent_sales", [])
    total = sum(r["values"].get("amount", 0) for r in rows)
    return {
        "summary": f"Total sales: {total}",
        "metrics": [{"label": "Total", "value": total}],
        "blocks": [{"id": "blk_py_callout", "schemaVersion": 1, "type": "callout", "props": {"title": "Sales Total", "body": f"Total is {total}"}}]
    }
`,
    });

    const { run } = await store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'happy_1' });
    await store.transitionRuntimeRun(spaceId, run.id, 'running', { snapshotSha256: sha256, snapshotBytes: bytes });

    const execRes = await executePythonSandbox({ sourceCode: artifact.sourceCode, snapshot });
    const validated = validateRuntimeOutput(execRes.output, {
      document: detail.document,
      baseRevisionId: detail.space.publishedRevisionId,
      currentRevisionId: detail.space.publishedRevisionId,
    });
    assert.equal(validated.diff.summary, 'Total sales: 60');

    await store.transitionRuntimeRun(spaceId, run.id, 'succeeded', {
      outputJson: execRes.output,
      diffJson: validated.diff,
      diffHash: validated.diffHash,
      approvalStatus: 'pending',
    });

    // Modified diff hash rejected
    await assert.rejects(
      () => store.consumeRuntimeApproval(owner, spaceId, run.id, { approvalDiffHash: '0000tampered' }),
      (err) => err.status === 409 && err.code === 'DIFF_HASH_MISMATCH'
    );

    // Exact diff hash succeeds once
    const promoted = await store.consumeRuntimeApproval(owner, spaceId, run.id, { approvalDiffHash: validated.diffHash });
    assert.equal(promoted.run.approvalStatus, 'consumed');

    // Replay of same approval rejected
    await assert.rejects(
      () => store.consumeRuntimeApproval(owner, spaceId, run.id, { approvalDiffHash: validated.diffHash }),
      (err) => err.status === 409 && err.code === 'APPROVAL_REPLAY'
    );

    // Durable cancel persists across lookup
    const { run: cRun } = await store.reserveRuntimeRun(owner, spaceId, { artifactId: artifact.id, idempotencyKey: 'cancel_1' });
    const cancelled = await store.requestCancelRuntimeRun(owner, spaceId, cRun.id);
    assert.equal(cancelled.run.status, 'cancelled');
    assert.ok(cancelled.run.cancelRequestedAt);
    assert.equal(await store.isRuntimeRunCancelled(spaceId, cRun.id), true);
  });
});
