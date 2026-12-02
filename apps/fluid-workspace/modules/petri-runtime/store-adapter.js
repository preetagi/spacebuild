import { createHash, randomUUID } from 'node:crypto';

const MAX_TOKEN_BYTES = 16_384;
const UTF8_ENCODER = new TextEncoder();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertTokenByteLimit(value) {
  const serialized = JSON.stringify(value) ?? 'null';
  const byteLength = UTF8_ENCODER.encode(serialized).byteLength;
  if (byteLength > MAX_TOKEN_BYTES) {
    throw new Error(
      `Petri token payload exceeds ${MAX_TOKEN_BYTES} byte limit (got ${byteLength} bytes).`
    );
  }
  return byteLength;
}

function genId(prefix) {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`;
}

function hashJson(value) {
  return createHash('sha256').update(JSON.stringify(value) ?? '').digest('hex');
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function toDate(value) {
  if (value instanceof Date) return value;
  return value ? new Date(value) : new Date();
}

function toNullableDate(value) {
  if (!value) return null;
  return value instanceof Date ? value : new Date(value);
}

function asUuidOrNull(value) {
  return typeof value === 'string' && UUID_RE.test(value) ? value : null;
}

function deterministicUuid(value) {
  if (typeof value === 'string' && UUID_RE.test(value)) return value;
  const h = createHash('sha256').update(String(value ?? 'system')).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function mapBlockRow(row) {
  return {
    spaceId: row.space_id,
    blockId: row.block_id,
    tenantId: row.tenant_id,
    cardId: row.card_id ?? null,
    type: row.type,
    propsJson: row.props_json ?? {},
    dataRefJson: row.data_ref_json ?? null,
    version: Number(row.version),
    tombstone: Boolean(row.tombstone),
    provenanceJson: row.provenance_json ?? {},
    updatedAt: toDate(row.updated_at),
  };
}

function mapTransitionRow(row) {
  return {
    transitionId: row.transition_id,
    runId: row.run_id,
    spaceId: row.space_id ?? null,
    tenantId: row.tenant_id,
    branchId: row.branch_id,
    joinKey: row.join_key ?? null,
    lane: row.lane,
    name: row.name,
    status: row.status,
    leaseOwner: row.lease_owner ?? null,
    leaseGeneration: Number(row.lease_generation ?? 0),
    inputTokenJson: row.input_token_json ?? {},
    outputTokenJson: row.output_token_json ?? null,
    expiresAt: toDate(row.expires_at),
    createdAt: toDate(row.created_at),
    updatedAt: toDate(row.updated_at),
  };
}

function mapEventRow(row) {
  return {
    eventSeq: Number(row.event_seq),
    spaceId: row.space_id,
    tenantId: row.tenant_id,
    runId: row.run_id ?? null,
    actorUserId: row.actor_user_id ?? null,
    targetBlockId: row.target_block_id ?? null,
    eventType: row.event_type,
    payloadJson: row.payload_json ?? {},
    createdAt: toDate(row.created_at),
  };
}

function mapConfirmationRow(row) {
  return {
    id: row.id,
    requestId: row.request_id,
    tenantId: row.tenant_id,
    actorUserId: row.actor_user_id,
    spaceId: row.space_id ?? null,
    actionKind: row.action_kind,
    targetRef: row.target_ref,
    payloadHash: row.payload_hash,
    permissionSnapshotHash: row.permission_snapshot_hash,
    payloadJson: row.payload_json ?? {},
    status: row.status,
    expiresAt: toDate(row.expires_at),
    consumedAt: toNullableDate(row.consumed_at),
    createdAt: toDate(row.created_at),
  };
}

function buildTimeoutErrorPatch(t) {
  const inp = t.inputTokenJson ?? {};
  return {
    kind: 'block_error_patch',
    runId: t.runId,
    branchId: t.branchId,
    inputRevision: typeof inp.inputRevision === 'number' ? inp.inputRevision : 0,
    traceId: typeof inp.traceId === 'string' && inp.traceId ? inp.traceId : t.runId,
    spaceId: t.spaceId ?? (typeof inp.spaceId === 'string' ? inp.spaceId : ''),
    actorId: typeof inp.actorId === 'string' && inp.actorId ? inp.actorId : 'system',
    tenantId: t.tenantId,
    blockId: typeof inp.blockId === 'string' && inp.blockId ? inp.blockId : t.branchId,
    errorCode: 'TRANSITION_TIMEOUT',
    userMessage: 'This item took longer than expected to load. Please try again in a moment.',
    retryable: true,
  };
}

/**
 * Creates a PetriStoreAdapter backed by either PostgreSQL (`pool`) or full In-Memory Parity Mode (`pool === null`).
 */
export function createPetriStoreAdapter({ pool = null, onLocalNotify = null } = {}) {
  const usePg = Boolean(pool);

  // In-memory parity state
  const mem = {
    runs: new Map(),
    runDedup: new Map(),
    transitions: new Map(),
    transitionOrder: [],
    blocks: new Map(),
    events: [],
    eventSeq: 0,
    confirmations: new Map(),
    assets: new Map(),
    lineage: new Map(),
    memberships: new Map(),
    cardPermissions: new Map(),
    contextGrants: new Map(),
    entitlements: new Map(),
    usageLedger: [],
  };
  const minRetainedSeqBySpace = new Map();

  async function createRun(input) {
    const runId = input.runId ?? genId('nreq');
    if (!usePg) {
      const dedupKey = `${input.actorUserId}::${input.clientRequestKey}`;
      const existingId = mem.runDedup.get(dedupKey);
      if (existingId && mem.runs.has(existingId)) {
        return { runId: existingId, deduplicated: true };
      }
      const now = new Date();
      mem.runs.set(runId, {
        runId,
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        clientRequestKey: input.clientRequestKey,
        payloadHash: input.payloadHash,
        spaceId: input.spaceId ?? null,
        baseRevisionId: input.baseRevisionId ?? null,
        intent: input.intent,
        status: 'queued',
        promptText: input.promptText,
        resultJson: null,
        errorJson: null,
        createdAt: now,
        updatedAt: now,
      });
      mem.runDedup.set(dedupKey, runId);
      return { runId, deduplicated: false };
    }

    const actorUuid = deterministicUuid(input.actorUserId);
    const ins = await pool.query(
      `INSERT INTO public.nebula_requests (
         id, tenant_id, actor_user_id, client_request_key, payload_hash,
         space_id, base_revision_id, intent, status, prompt_text
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'queued', $9)
       ON CONFLICT (actor_user_id, client_request_key) DO NOTHING
       RETURNING id`,
      [
        runId,
        input.tenantId,
        actorUuid,
        input.clientRequestKey,
        input.payloadHash,
        input.spaceId ?? null,
        input.baseRevisionId ?? null,
        input.intent,
        input.promptText,
      ]
    );
    if (ins.rowCount > 0) {
      return { runId: ins.rows[0].id, deduplicated: false };
    }
    const existing = await pool.query(
      `SELECT id FROM public.nebula_requests WHERE actor_user_id = $1 AND client_request_key = $2 LIMIT 1`,
      [actorUuid, input.clientRequestKey]
    );
    return { runId: existing.rows[0].id, deduplicated: true };
  }

  async function getRun(runId) {
    if (!usePg) {
      const r = mem.runs.get(runId);
      return r ? clone(r) : null;
    }
    const res = await pool.query(`SELECT * FROM public.nebula_requests WHERE id = $1 LIMIT 1`, [runId]);
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      runId: r.id,
      tenantId: r.tenant_id,
      actorUserId: r.actor_user_id,
      clientRequestKey: r.client_request_key,
      spaceId: r.space_id ?? null,
      intent: r.intent,
      status: r.status,
      promptText: r.prompt_text,
      resultJson: r.result_json ?? null,
      errorJson: r.error_json ?? null,
      createdAt: toDate(r.created_at),
      updatedAt: toDate(r.updated_at),
    };
  }

  async function updateRunStatus({ runId, status, resultJson = null, errorJson = null }) {
    if (!usePg) {
      const r = mem.runs.get(runId);
      if (!r) return;
      r.status = status;
      if (resultJson !== null && resultJson !== undefined) r.resultJson = clone(resultJson);
      if (errorJson !== null && errorJson !== undefined) r.errorJson = clone(errorJson);
      r.updatedAt = new Date();
      return;
    }
    await pool.query(
      `UPDATE public.nebula_requests
       SET status = $2,
           result_json = COALESCE($3::jsonb, result_json),
           error_json = COALESCE($4::jsonb, error_json),
           completed_at = CASE WHEN $2 IN ('completed', 'failed', 'cancelled') THEN now() ELSE completed_at END,
           updated_at = now()
       WHERE id = $1`,
      [
        runId,
        status,
        resultJson ? JSON.stringify(resultJson) : null,
        errorJson ? JSON.stringify(errorJson) : null,
      ]
    );
  }

  async function enqueueTransitions(transitions) {
    if (!Array.isArray(transitions) || transitions.length === 0) return [];
    for (const t of transitions) {
      assertTokenByteLimit(t.inputTokenJson ?? {});
    }
    if (!usePg) {
      const now = new Date();
      const created = [];
      for (const t of transitions) {
        const record = {
          transitionId: genId('ptr'),
          runId: t.runId,
          spaceId: t.spaceId ?? null,
          tenantId: t.tenantId,
          branchId: t.branchId,
          joinKey: t.joinKey ?? null,
          lane: t.lane,
          name: t.name,
          status: 'pending',
          leaseOwner: null,
          leaseGeneration: 0,
          inputTokenJson: clone(t.inputTokenJson ?? {}),
          outputTokenJson: null,
          expiresAt: toDate(t.expiresAt),
          createdAt: now,
          updatedAt: now,
        };
        mem.transitions.set(record.transitionId, record);
        mem.transitionOrder.push(record.transitionId);
        created.push(clone(record));
      }
      return created;
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = [];
      for (const t of transitions) {
        const res = await client.query(
          `INSERT INTO public.petri_transitions (
             run_id, space_id, tenant_id, branch_id, join_key, lane, name, status, input_token_json, expires_at
           ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8::jsonb, $9)
           RETURNING *`,
          [
            t.runId,
            t.spaceId ?? null,
            t.tenantId,
            t.branchId,
            t.joinKey ?? null,
            t.lane,
            t.name,
            JSON.stringify(t.inputTokenJson ?? {}),
            toDate(t.expiresAt),
          ]
        );
        created.push(mapTransitionRow(res.rows[0]));
      }
      await client.query('COMMIT');
      return created;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function claimNextTransition(lanes, leaseOwner, leaseDurationMs) {
    if (!Array.isArray(lanes) || lanes.length === 0) return null;
    if (!usePg) {
      const nowMs = Date.now();
      const laneSet = new Set(lanes);
      for (const tid of mem.transitionOrder) {
        const t = mem.transitions.get(tid);
        if (!t) continue;
        if (t.status !== 'pending' || !laneSet.has(t.lane)) continue;
        if (t.expiresAt.getTime() <= nowMs) continue;
        t.status = 'claimed';
        t.leaseOwner = leaseOwner;
        t.leaseGeneration += 1;
        t.expiresAt = new Date(Math.min(t.expiresAt.getTime(), nowMs + leaseDurationMs));
        t.updatedAt = new Date(nowMs);
        return clone(t);
      }
      return null;
    }

    const res = await pool.query(
      `WITH next_row AS (
         SELECT transition_id
         FROM public.petri_transitions
         WHERE status = 'pending'
           AND lane = ANY($1::text[])
           AND expires_at > now()
         ORDER BY created_at ASC, transition_id ASC
         FOR UPDATE SKIP LOCKED
         LIMIT 1
       )
       UPDATE public.petri_transitions pt
       SET status = 'claimed',
           lease_owner = $2,
           lease_generation = pt.lease_generation + 1,
           expires_at = LEAST(pt.expires_at, now() + ($3 * interval '1 millisecond')),
           updated_at = now()
       FROM next_row
       WHERE pt.transition_id = next_row.transition_id
       RETURNING pt.*`,
      [lanes, leaseOwner, Math.max(1, Number(leaseDurationMs) || 30_000)]
    );
    return res.rowCount > 0 ? mapTransitionRow(res.rows[0]) : null;
  }

  async function completeTransitionFenced(input) {
    if (input.outputTokenJson !== null && input.outputTokenJson !== undefined) {
      assertTokenByteLimit(input.outputTokenJson);
    }
    if (!usePg) {
      const t = mem.transitions.get(input.transitionId);
      if (
        !t ||
        t.status !== 'claimed' ||
        t.leaseOwner !== input.leaseOwner ||
        t.leaseGeneration !== input.leaseGeneration
      ) {
        return false;
      }
      t.status = input.status;
      t.outputTokenJson = input.outputTokenJson ? clone(input.outputTokenJson) : null;
      t.updatedAt = new Date();
      return true;
    }

    const res = await pool.query(
      `UPDATE public.petri_transitions
       SET status = $4,
           output_token_json = $5::jsonb,
           updated_at = now()
       WHERE transition_id = $1
         AND status = 'claimed'
         AND lease_owner = $2
         AND lease_generation = $3
       RETURNING transition_id`,
      [
        input.transitionId,
        input.leaseOwner,
        input.leaseGeneration,
        input.status,
        input.outputTokenJson !== null && input.outputTokenJson !== undefined
          ? JSON.stringify(input.outputTokenJson)
          : null,
      ]
    );
    return res.rowCount > 0;
  }

  async function listRunJoinSiblings(runId, joinKey) {
    if (!usePg) {
      const out = [];
      for (const tid of mem.transitionOrder) {
        const t = mem.transitions.get(tid);
        if (t && t.runId === runId && t.joinKey === joinKey) {
          out.push(clone(t));
        }
      }
      return out;
    }

    const res = await pool.query(
      `SELECT * FROM public.petri_transitions
       WHERE run_id = $1 AND join_key = $2
       ORDER BY created_at ASC, transition_id ASC`,
      [runId, joinKey]
    );
    return res.rows.map(mapTransitionRow);
  }

  async function ensureJoinTransition(input) {
    assertTokenByteLimit(input.inputTokenJson ?? {});
    if (!usePg) {
      for (const tid of mem.transitionOrder) {
        const t = mem.transitions.get(tid);
        if (t && t.runId === input.runId && t.joinKey === input.joinKey && t.name === 'join_commit') {
          return null;
        }
      }
      const now = new Date();
      const record = {
        transitionId: genId('ptr'),
        runId: input.runId,
        spaceId: input.spaceId ?? null,
        tenantId: input.tenantId,
        branchId: input.branchId,
        joinKey: input.joinKey,
        lane: input.lane,
        name: 'join_commit',
        status: 'pending',
        leaseOwner: null,
        leaseGeneration: 0,
        inputTokenJson: clone(input.inputTokenJson ?? {}),
        outputTokenJson: null,
        expiresAt: toDate(input.expiresAt),
        createdAt: now,
        updatedAt: now,
      };
      mem.transitions.set(record.transitionId, record);
      mem.transitionOrder.push(record.transitionId);
      return clone(record);
    }

    const res = await pool.query(
      `INSERT INTO public.petri_transitions (
         run_id, space_id, tenant_id, branch_id, join_key, lane, name, status, input_token_json, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, 'join_commit', 'pending', $7::jsonb, $8)
       ON CONFLICT (run_id, join_key, name)
       WHERE name = 'join_commit' AND join_key IS NOT NULL
       DO NOTHING
       RETURNING *`,
      [
        input.runId,
        input.spaceId ?? null,
        input.tenantId,
        input.branchId,
        input.joinKey,
        input.lane,
        JSON.stringify(input.inputTokenJson ?? {}),
        toDate(input.expiresAt),
      ]
    );
    return res.rowCount > 0 ? mapTransitionRow(res.rows[0]) : null;
  }

  async function sweepExpired(now = new Date()) {
    const cutoff = toDate(now);
    if (!usePg) {
      const cutoffMs = cutoff.getTime();
      const expired = [];
      for (const tid of mem.transitionOrder) {
        const t = mem.transitions.get(tid);
        if (!t) continue;
        if ((t.status === 'pending' || t.status === 'claimed') && t.expiresAt.getTime() <= cutoffMs) {
          t.status = 'timeout';
          if (t.outputTokenJson == null) {
            t.outputTokenJson = buildTimeoutErrorPatch(t);
          }
          t.updatedAt = new Date();
          expired.push(clone(t));
        }
      }
      return expired;
    }

    const res = await pool.query(
      `UPDATE public.petri_transitions
       SET status = 'timeout',
           output_token_json = COALESCE(
             output_token_json,
             jsonb_build_object(
               'kind', 'block_error_patch',
               'runId', run_id,
               'branchId', branch_id,
               'inputRevision', COALESCE((input_token_json->>'inputRevision')::int, 0),
               'traceId', COALESCE(NULLIF(input_token_json->>'traceId', ''), run_id),
               'spaceId', COALESCE(space_id, input_token_json->>'spaceId', ''),
               'actorId', COALESCE(NULLIF(input_token_json->>'actorId', ''), 'system'),
               'tenantId', tenant_id,
               'blockId', COALESCE(NULLIF(input_token_json->>'blockId', ''), branch_id),
               'errorCode', 'TRANSITION_TIMEOUT',
               'userMessage', 'This item took longer than expected to load. Please try again in a moment.',
               'retryable', true
             )
           ),
           updated_at = now()
       WHERE status IN ('pending', 'claimed')
         AND expires_at <= $1
       RETURNING *`,
      [cutoff]
    );
    return res.rows.map(mapTransitionRow);
  }

  async function getBlock(spaceId, blockId) {
    if (!usePg) {
      const b = mem.blocks.get(`${spaceId}::${blockId}`);
      return b ? clone(b) : null;
    }
    const res = await pool.query(
      `SELECT * FROM public.space_blocks WHERE space_id = $1 AND block_id = $2 LIMIT 1`,
      [spaceId, blockId]
    );
    return res.rowCount > 0 ? mapBlockRow(res.rows[0]) : null;
  }

  async function listBlocks(spaceId, includeTombstones = false) {
    if (!usePg) {
      const out = [];
      for (const b of mem.blocks.values()) {
        if (b.spaceId === spaceId && (includeTombstones || !b.tombstone)) {
          out.push(clone(b));
        }
      }
      return out.sort((a, b) => a.blockId.localeCompare(b.blockId));
    }
    const res = await pool.query(
      `SELECT * FROM public.space_blocks
       WHERE space_id = $1 ${includeTombstones ? '' : 'AND tombstone = false'}
       ORDER BY updated_at ASC, block_id ASC`,
      [spaceId]
    );
    return res.rows.map(mapBlockRow);
  }

  async function initBlockOrPinVersion(input) {
    if (!usePg) {
      const key = `${input.spaceId}::${input.blockId}`;
      const existing = mem.blocks.get(key);
      if (existing) {
        return clone(existing);
      }
      const record = {
        spaceId: input.spaceId,
        blockId: input.blockId,
        tenantId: input.tenantId,
        cardId: input.cardId ?? null,
        type: input.type,
        propsJson: clone(input.propsJson ?? {}),
        dataRefJson: null,
        version: Math.max(1, input.targetVersion ?? 1),
        tombstone: false,
        provenanceJson: clone(input.provenanceJson ?? {}),
        updatedAt: new Date(),
      };
      mem.blocks.set(key, record);
      return clone(record);
    }

    const ins = await pool.query(
      `INSERT INTO public.space_blocks (
         space_id, block_id, tenant_id, card_id, type, props_json, version, tombstone, provenance_json
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, false, $8::jsonb)
       ON CONFLICT (space_id, block_id) DO NOTHING
       RETURNING *`,
      [
        input.spaceId,
        input.blockId,
        input.tenantId,
        input.cardId ?? null,
        input.type,
        JSON.stringify(input.propsJson ?? {}),
        Math.max(1, input.targetVersion ?? 1),
        JSON.stringify(input.provenanceJson ?? {}),
      ]
    );
    if (ins.rowCount > 0) return mapBlockRow(ins.rows[0]);
    const existing = await getBlock(input.spaceId, input.blockId);
    return existing;
  }

  async function applyBlockPatchCas(input) {
    if (!usePg) {
      const key = `${input.spaceId}::${input.blockId}`;
      const b = mem.blocks.get(key);
      if (!b || b.tombstone || b.version !== input.expectedVersion) {
        return { applied: false, conflict: true, block: b ? clone(b) : null };
      }
      b.propsJson = clone(input.propsJson ?? {});
      b.dataRefJson = input.dataRefJson ? clone(input.dataRefJson) : null;
      if (input.provenanceJson !== undefined) {
        b.provenanceJson = clone(input.provenanceJson ?? {});
      }
      b.version += 1;
      b.updatedAt = new Date();
      return { applied: true, conflict: false, block: clone(b) };
    }

    const res = await pool.query(
      `UPDATE public.space_blocks
       SET props_json = $4::jsonb,
           data_ref_json = $5::jsonb,
           provenance_json = COALESCE($6::jsonb, provenance_json),
           version = version + 1,
           updated_at = now()
       WHERE space_id = $1
         AND block_id = $2
         AND tombstone = false
         AND version = $3
       RETURNING *`,
      [
        input.spaceId,
        input.blockId,
        input.expectedVersion,
        JSON.stringify(input.propsJson ?? {}),
        input.dataRefJson ? JSON.stringify(input.dataRefJson) : null,
        input.provenanceJson ? JSON.stringify(input.provenanceJson) : null,
      ]
    );
    if (res.rowCount > 0) {
      return { applied: true, conflict: false, block: mapBlockRow(res.rows[0]) };
    }
    const current = await getBlock(input.spaceId, input.blockId);
    return { applied: false, conflict: true, block: current };
  }

  async function mutateBlockCas({ spaceId, tenantId, delta }) {
    if (!usePg) {
      const key = `${spaceId}::${delta.blockId}`;
      const b = mem.blocks.get(key);
      if (delta.operation === 'delete') {
        if (!b || b.tombstone || b.version !== delta.expectedVersion) {
          return { applied: false, conflict: true, block: b ? clone(b) : null };
        }
        b.tombstone = true;
        b.version += 1;
        b.updatedAt = new Date();
        return { applied: true, conflict: false, block: clone(b) };
      }
      if (!b) {
        if (delta.expectedVersion !== 0) {
          return { applied: false, conflict: true, block: null };
        }
        const created = {
          spaceId,
          blockId: delta.blockId,
          tenantId,
          cardId: delta.cardId ?? null,
          type: delta.blockType ?? 'block',
          propsJson: clone(delta.propsPatch ?? {}),
          dataRefJson: null,
          version: 1,
          tombstone: false,
          provenanceJson: { source: 'ui_mutation' },
          updatedAt: new Date(),
        };
        mem.blocks.set(key, created);
        return { applied: true, conflict: false, block: clone(created) };
      }
      if (b.tombstone || b.version !== delta.expectedVersion) {
        return { applied: false, conflict: true, block: clone(b) };
      }
      if (delta.propsPatch) {
        b.propsJson = { ...b.propsJson, ...clone(delta.propsPatch) };
      }
      if (delta.cardId !== undefined) b.cardId = delta.cardId;
      if (delta.blockType !== undefined) b.type = delta.blockType;
      b.version += 1;
      b.updatedAt = new Date();
      return { applied: true, conflict: false, block: clone(b) };
    }

    if (delta.operation === 'delete') {
      const res = await pool.query(
        `UPDATE public.space_blocks
         SET tombstone = true,
             version = version + 1,
             updated_at = now()
         WHERE space_id = $1
           AND block_id = $2
           AND tombstone = false
           AND version = $3
         RETURNING *`,
        [spaceId, delta.blockId, delta.expectedVersion]
      );
      if (res.rowCount > 0) return { applied: true, conflict: false, block: mapBlockRow(res.rows[0]) };
      return { applied: false, conflict: true, block: await getBlock(spaceId, delta.blockId) };
    }

    if (delta.expectedVersion === 0) {
      const ins = await pool.query(
        `INSERT INTO public.space_blocks (
           space_id, block_id, tenant_id, card_id, type, props_json, version, tombstone, provenance_json
         ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, 1, false, '{"source":"ui_mutation"}'::jsonb)
         ON CONFLICT (space_id, block_id) DO NOTHING
         RETURNING *`,
        [
          spaceId,
          delta.blockId,
          tenantId,
          delta.cardId ?? null,
          delta.blockType ?? 'block',
          JSON.stringify(delta.propsPatch ?? {}),
        ]
      );
      if (ins.rowCount > 0) return { applied: true, conflict: false, block: mapBlockRow(ins.rows[0]) };
      return { applied: false, conflict: true, block: await getBlock(spaceId, delta.blockId) };
    }

    const res = await pool.query(
      `UPDATE public.space_blocks
       SET props_json = props_json || $4::jsonb,
           card_id = COALESCE($5, card_id),
           type = COALESCE($6, type),
           version = version + 1,
           updated_at = now()
       WHERE space_id = $1
         AND block_id = $2
         AND tombstone = false
         AND version = $3
       RETURNING *`,
      [
        spaceId,
        delta.blockId,
        delta.expectedVersion,
        JSON.stringify(delta.propsPatch ?? {}),
        delta.cardId ?? null,
        delta.blockType ?? null,
      ]
    );
    if (res.rowCount > 0) return { applied: true, conflict: false, block: mapBlockRow(res.rows[0]) };
    return { applied: false, conflict: true, block: await getBlock(spaceId, delta.blockId) };
  }

  async function appendSpaceEvent(input) {
    if (!usePg) {
      mem.eventSeq += 1;
      const record = {
        eventSeq: mem.eventSeq,
        spaceId: input.spaceId,
        tenantId: input.tenantId,
        runId: input.runId ?? null,
        actorUserId: input.actorUserId ?? null,
        targetBlockId: input.targetBlockId ?? null,
        eventType: input.eventType,
        payloadJson: clone(input.payloadJson ?? {}),
        createdAt: new Date(),
      };
      mem.events.push(record);
      onLocalNotify?.({ spaceId: record.spaceId, eventSeq: record.eventSeq });
      return clone(record);
    }

    const res = await pool.query(
      `INSERT INTO public.space_event_log (
         space_id, tenant_id, run_id, actor_user_id, target_block_id, event_type, payload_json
       ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
       RETURNING *`,
      [
        input.spaceId,
        input.tenantId,
        input.runId ?? null,
        asUuidOrNull(input.actorUserId),
        input.targetBlockId ?? null,
        input.eventType,
        JSON.stringify(input.payloadJson ?? {}),
      ]
    );
    return mapEventRow(res.rows[0]);
  }

  async function listSpaceEventsAfter(spaceId, afterEventSeq, limit = 100) {
    const cap = Math.max(1, Math.min(1000, Number(limit) || 100));
    if (!usePg) {
      const events = mem.events
        .filter((e) => e.spaceId === spaceId && e.eventSeq > afterEventSeq)
        .slice(0, cap)
        .map(clone);
      events.compacted = Number(afterEventSeq) > 0 && Number(afterEventSeq) <= (minRetainedSeqBySpace.get(spaceId) ?? 0);
      return events;
    }

    const res = await pool.query(
      `SELECT * FROM public.space_event_log
       WHERE space_id = $1 AND event_seq > $2
       ORDER BY event_seq ASC
       LIMIT $3`,
      [spaceId, afterEventSeq, cap]
    );
    const events = res.rows.map(mapEventRow);
    events.compacted = Number(afterEventSeq) > 0 && Number(afterEventSeq) <= (await getCompactedHorizonSeq(spaceId));
    return events;
  }

  async function getCompactedHorizonSeq(spaceId) {
    if (!usePg) return minRetainedSeqBySpace.get(spaceId) ?? 0;
    const res = await pool.query(
      `SELECT MIN(event_seq)::bigint AS first_seq FROM public.space_event_log WHERE space_id = $1`,
      [spaceId]
    );
    const firstSeq = Number(res.rows[0]?.first_seq ?? 0);
    return Math.max(minRetainedSeqBySpace.get(spaceId) ?? 0, firstSeq > 0 ? firstSeq - 1 : 0);
  }

  async function pruneOldSpaceEvents({ maxAgeMs = 7 * 24 * 3600 * 1000, batchLimit = 5000 } = {}) {
    const age = Number(maxAgeMs);
    const cap = Math.max(1, Math.min(5000, Math.floor(Number(batchLimit) || 5000)));
    const cutoff = new Date(Date.now() - (Number.isFinite(age) && age >= 0 ? age : 7 * 24 * 3600 * 1000));
    if (!usePg) {
      const latestBySpace = new Map();
      for (const event of mem.events) latestBySpace.set(event.spaceId, event.eventSeq);
      let pruneCount = 0;
      mem.events = mem.events.filter((event) => {
        if (pruneCount >= cap || event.createdAt >= cutoff || event.eventSeq === latestBySpace.get(event.spaceId)) return true;
        pruneCount += 1;
        minRetainedSeqBySpace.set(event.spaceId, Math.max(minRetainedSeqBySpace.get(event.spaceId) ?? 0, event.eventSeq));
        return false;
      });
      return { pruneCount };
    }
    const res = await pool.query(
      `DELETE FROM public.space_event_log WHERE event_seq IN (
         SELECT event_seq FROM public.space_event_log WHERE created_at < $1
         ORDER BY event_seq ASC LIMIT $2
       ) RETURNING space_id, event_seq`,
      [cutoff, cap]
    );
    for (const row of res.rows || []) {
      minRetainedSeqBySpace.set(row.space_id, Math.max(minRetainedSeqBySpace.get(row.space_id) ?? 0, Number(row.event_seq)));
    }
    return { pruneCount: res.rowCount ?? res.rows?.length ?? 0 };
  }

  async function getLatestEventSeq(spaceId) {
    if (!usePg) {
      let maxSeq = 0;
      for (const e of mem.events) {
        if (e.spaceId === spaceId && e.eventSeq > maxSeq) {
          maxSeq = e.eventSeq;
        }
      }
      return maxSeq;
    }

    const res = await pool.query(
      `SELECT COALESCE(MAX(event_seq), 0)::bigint AS latest_seq
       FROM public.space_event_log
       WHERE space_id = $1`,
      [spaceId]
    );
    return Number(res.rows[0]?.latest_seq ?? 0);
  }

  async function recordUsageMetrics(input) {
    if (!usePg) {
      mem.usageLedger.push({
        id: genId('nusg'),
        ...clone(input),
        createdAt: new Date(),
      });
      return;
    }

    await pool.query(
      `INSERT INTO public.nebula_usage_ledger (
         request_id, job_id, tenant_id, actor_user_id, space_id, intent,
         provider, model_id, input_tokens, output_tokens, cost_microcents,
         latency_ms, outcome, compute_cpu_ms, compute_mem_mb_sec, gpu_ms, artifact_uri
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
      [
        input.requestId,
        input.jobId ?? null,
        input.tenantId,
        deterministicUuid(input.actorUserId),
        input.spaceId ?? null,
        input.intent,
        input.provider,
        input.modelId,
        input.inputTokens ?? 0,
        input.outputTokens ?? 0,
        input.costMicrocents ?? 0,
        input.latencyMs ?? 0,
        input.outcome ?? 'succeeded',
        input.computeCpuMs ?? 0,
        input.computeMemMbSec ?? 0,
        input.gpuMs ?? 0,
        input.artifactUri ?? null,
      ]
    );
  }

  // ---- Confirmations (PERMISSION_ADMIN) ----
  async function createConfirmation(input) {
    const id = genId('ncfm');
    const expiresAt = toDate(input.expiresAt ?? Date.now() + 10 * 60_000);
    const payloadHash = hashJson(input.payloadJson ?? {});
    const permissionSnapshotHash = input.permissionSnapshotHash ?? '';
    if (!usePg) {
      const record = {
        id,
        requestId: input.requestId,
        tenantId: input.tenantId,
        actorUserId: input.actorUserId,
        spaceId: input.spaceId ?? null,
        actionKind: input.actionKind,
        targetRef: input.targetRef,
        payloadHash,
        permissionSnapshotHash,
        payloadJson: clone(input.payloadJson ?? {}),
        status: 'pending',
        expiresAt,
        consumedAt: null,
        createdAt: new Date(),
      };
      mem.confirmations.set(id, record);
      return clone(record);
    }

    const res = await pool.query(
      `INSERT INTO public.nebula_confirmations (
         id, request_id, tenant_id, actor_user_id, space_id, action_kind,
         target_ref, payload_hash, permission_snapshot_hash, payload_json, status, expires_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, 'pending', $11)
       RETURNING *`,
      [
        id,
        input.requestId,
        input.tenantId,
        deterministicUuid(input.actorUserId),
        input.spaceId ?? null,
        input.actionKind,
        input.targetRef,
        payloadHash,
        permissionSnapshotHash,
        JSON.stringify(input.payloadJson ?? {}),
        expiresAt,
      ]
    );
    return mapConfirmationRow(res.rows[0]);
  }

  async function consumeConfirmation({ confirmationId, actorUserId }) {
    if (!usePg) {
      const row = mem.confirmations.get(confirmationId);
      if (!row) throw new Error('Confirmation not found.');
      if (row.actorUserId !== actorUserId) throw new Error('Only the requesting user may approve this action.');
      if (row.status !== 'pending' || row.consumedAt) throw new Error('Confirmation has already been used.');
      if (row.expiresAt.getTime() <= Date.now()) throw new Error('Confirmation expired.');
      row.status = 'consumed';
      row.consumedAt = new Date();
      return clone(row);
    }

    const actorUuid = deterministicUuid(actorUserId);
    const res = await pool.query(
      `UPDATE public.nebula_confirmations
       SET status = 'consumed', consumed_at = now()
       WHERE id = $1
         AND actor_user_id = $2
         AND status = 'pending'
         AND expires_at > now()
       RETURNING *`,
      [confirmationId, actorUuid]
    );
    if (res.rowCount === 0) throw new Error('Confirmation not found, expired, or already consumed.');
    return mapConfirmationRow(res.rows[0]);
  }

  async function rejectConfirmation({ confirmationId, actorUserId }) {
    if (!usePg) {
      const row = mem.confirmations.get(confirmationId);
      if (!row || row.actorUserId !== actorUserId) throw new Error('Confirmation not found.');
      row.status = 'rejected';
      return clone(row);
    }
    const res = await pool.query(
      `UPDATE public.nebula_confirmations
       SET status = 'rejected'
       WHERE id = $1 AND actor_user_id = $2 AND status = 'pending'
       RETURNING *`,
      [confirmationId, deterministicUuid(actorUserId)]
    );
    if (res.rowCount === 0) throw new Error('Pending confirmation not found.');
    return mapConfirmationRow(res.rows[0]);
  }

  // ---- Asset Catalog & Board Lineage ----
  async function queryAssetCatalog({ tenantId, spaceId = null, terms = [] }) {
    const cleanTerms = Array.isArray(terms) ? terms.map((t) => String(t).toLowerCase()).filter(Boolean) : [];
    if (!usePg) {
      const out = [];
      for (const a of mem.assets.values()) {
        if (a.tenantId !== tenantId) continue;
        if (spaceId && a.spaceId && a.spaceId !== spaceId) continue;
        if (cleanTerms.length > 0) {
          const hay = `${a.canonicalName} ${a.competingGroupKey ?? ''} ${JSON.stringify(a.definitionJson)}`.toLowerCase();
          if (!cleanTerms.some((t) => hay.includes(t))) continue;
        }
        out.push(clone(a));
      }
      return out;
    }

    const res = await pool.query(
      `SELECT * FROM public.asset_catalog
       WHERE tenant_id = $1
         AND ($2::text IS NULL OR space_id IS NULL OR space_id = $2)
       ORDER BY updated_at DESC`,
      [tenantId, spaceId]
    );
    const mapped = res.rows.map((r) => ({
      assetId: r.asset_id,
      tenantId: r.tenant_id,
      spaceId: r.space_id ?? null,
      canonicalName: r.canonical_name,
      competingGroupKey: r.competing_group_key ?? null,
      definitionJson: r.definition_json ?? {},
      definitionHash: r.definition_hash,
      providerSource: r.provider_source,
      rebacScopeJson: r.rebac_scope_json ?? {},
    }));
    if (cleanTerms.length === 0) return mapped;
    return mapped.filter((a) => {
      const hay = `${a.canonicalName} ${a.competingGroupKey ?? ''} ${JSON.stringify(a.definitionJson)}`.toLowerCase();
      return cleanTerms.some((t) => hay.includes(t));
    });
  }

  async function upsertAssetCatalog(input) {
    const assetId = input.assetId ?? randomUUID();
    if (!usePg) {
      const record = {
        assetId,
        tenantId: input.tenantId,
        spaceId: input.spaceId ?? null,
        canonicalName: input.canonicalName,
        competingGroupKey: input.competingGroupKey ?? null,
        definitionJson: clone(input.definitionJson ?? {}),
        definitionHash: input.definitionHash ?? hashJson(input.definitionJson ?? input.canonicalName),
        providerSource: input.providerSource ?? 'catalog',
        rebacScopeJson: clone(input.rebacScopeJson ?? {}),
      };
      mem.assets.set(assetId, record);
      return clone(record);
    }
    const res = await pool.query(
      `INSERT INTO public.asset_catalog (
         asset_id, tenant_id, space_id, canonical_name, competing_group_key,
         definition_json, definition_hash, provider_source, rebac_scope_json
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9::jsonb)
       ON CONFLICT (asset_id) DO UPDATE SET
         canonical_name = EXCLUDED.canonical_name,
         competing_group_key = EXCLUDED.competing_group_key,
         definition_json = EXCLUDED.definition_json,
         definition_hash = EXCLUDED.definition_hash,
         provider_source = EXCLUDED.provider_source,
         rebac_scope_json = EXCLUDED.rebac_scope_json,
         updated_at = now()
       RETURNING *`,
      [
        assetId,
        input.tenantId,
        input.spaceId ?? null,
        input.canonicalName,
        input.competingGroupKey ?? null,
        JSON.stringify(input.definitionJson ?? {}),
        input.definitionHash ?? hashJson(input.definitionJson ?? input.canonicalName),
        input.providerSource ?? 'catalog',
        JSON.stringify(input.rebacScopeJson ?? {}),
      ]
    );
    const r = res.rows[0];
    return {
      assetId: r.asset_id,
      tenantId: r.tenant_id,
      spaceId: r.space_id ?? null,
      canonicalName: r.canonical_name,
      competingGroupKey: r.competing_group_key ?? null,
      definitionJson: r.definition_json ?? {},
      definitionHash: r.definition_hash,
      providerSource: r.provider_source,
      rebacScopeJson: r.rebac_scope_json ?? {},
    };
  }

  async function listBoardLineage(spaceId) {
    if (!usePg) {
      const out = [];
      for (const l of mem.lineage.values()) {
        if (l.spaceId === spaceId) out.push(clone(l));
      }
      return out;
    }
    const res = await pool.query(
      `SELECT * FROM public.board_lineage WHERE space_id = $1 ORDER BY created_at ASC`,
      [spaceId]
    );
    return res.rows.map((r) => ({
      lineageId: r.lineage_id,
      spaceId: r.space_id,
      blockId: r.block_id,
      assetId: r.asset_id,
      transformRef: r.transform_ref ?? null,
    }));
  }

  async function recordBoardLineage({ spaceId, blockId, assetId, transformRef = null }) {
    if (!usePg) {
      const key = `${spaceId}::${blockId}::${assetId}`;
      mem.lineage.set(key, {
        lineageId: randomUUID(),
        spaceId,
        blockId,
        assetId,
        transformRef,
      });
      return;
    }
    await pool.query(
      `INSERT INTO public.board_lineage (space_id, block_id, asset_id, transform_ref)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (space_id, block_id, asset_id) DO NOTHING`,
      [spaceId, blockId, assetId, transformRef]
    );
  }

  // ---- ReBAC Membership, Card Permissions & Grants ----
  async function getSpaceMembership({ spaceId, userId }) {
    if (!usePg) {
      const role = mem.memberships.get(`${spaceId}::${userId}`);
      return role ? { role } : null;
    }
    const res = await pool.query(
      `SELECT role FROM public.space_members WHERE space_id = $1 AND user_id = $2 LIMIT 1`,
      [spaceId, deterministicUuid(userId)]
    );
    return res.rowCount > 0 ? { role: res.rows[0].role } : null;
  }

  async function setSpaceMember({ spaceId, userId, role, invitedBy = null }) {
    if (!usePg) {
      if (role === 'none' || role === null) {
        mem.memberships.delete(`${spaceId}::${userId}`);
      } else {
        mem.memberships.set(`${spaceId}::${userId}`, role);
      }
      return;
    }
    const uid = deterministicUuid(userId);
    if (role === 'none' || role === null) {
      await pool.query(`DELETE FROM public.space_members WHERE space_id = $1 AND user_id = $2`, [spaceId, uid]);
      return;
    }
    await pool.query(
      `INSERT INTO public.space_members (space_id, user_id, role, invited_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (space_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
      [spaceId, uid, role, asUuidOrNull(invitedBy)]
    );
  }

  async function listCardPermissions({ spaceId, role }) {
    if (!usePg) {
      const out = [];
      for (const [key, access] of mem.cardPermissions.entries()) {
        const [sp, cardId, r] = key.split('::');
        if (sp === spaceId && r === role) {
          out.push({ cardId, access });
        }
      }
      return out;
    }
    const res = await pool.query(
      `SELECT card_id, access FROM public.card_permissions WHERE space_id = $1 AND role = $2`,
      [spaceId, role]
    );
    return res.rows.map((r) => ({ cardId: r.card_id, access: r.access }));
  }

  async function setCardPermission({ spaceId, cardId, role, access }) {
    if (!usePg) {
      mem.cardPermissions.set(`${spaceId}::${cardId}::${role}`, access);
      return;
    }
    await pool.query(
      `INSERT INTO public.card_permissions (space_id, card_id, role, access)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (space_id, card_id, role) DO UPDATE SET access = EXCLUDED.access`,
      [spaceId, cardId, role, access]
    );
  }

  async function getContextGrant({ spaceId, recipientUserId }) {
    if (!usePg) {
      const g = mem.contextGrants.get(`${spaceId}::${recipientUserId}`);
      return g ? clone(g) : null;
    }
    const res = await pool.query(
      `SELECT * FROM public.nebula_context_grants WHERE space_id = $1 AND recipient_user_id = $2 LIMIT 1`,
      [spaceId, deterministicUuid(recipientUserId)]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      id: r.id,
      tenantId: r.tenant_id,
      spaceId: r.space_id,
      ownerUserId: r.owner_user_id,
      recipientUserId: r.recipient_user_id,
      ownerShareEnabled: Boolean(r.owner_share_enabled),
      recipientAssistantEnabled: Boolean(r.recipient_assistant_enabled),
      revokedAt: toNullableDate(r.revoked_at),
    };
  }

  async function upsertContextGrant(input) {
    if (!usePg) {
      const key = `${input.spaceId}::${input.recipientUserId}`;
      const record = {
        id: mem.contextGrants.get(key)?.id ?? genId('ngrt'),
        tenantId: input.tenantId,
        spaceId: input.spaceId,
        ownerUserId: input.ownerUserId,
        recipientUserId: input.recipientUserId,
        ownerShareEnabled: Boolean(input.ownerShareEnabled),
        recipientAssistantEnabled: Boolean(input.recipientAssistantEnabled),
        revokedAt: toNullableDate(input.revokedAt),
      };
      mem.contextGrants.set(key, record);
      return;
    }
    await pool.query(
      `INSERT INTO public.nebula_context_grants (
         tenant_id, space_id, owner_user_id, recipient_user_id,
         owner_share_enabled, recipient_assistant_enabled, revoked_at
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (space_id, recipient_user_id) DO UPDATE SET
         owner_share_enabled = EXCLUDED.owner_share_enabled,
         recipient_assistant_enabled = EXCLUDED.recipient_assistant_enabled,
         revoked_at = EXCLUDED.revoked_at,
         updated_at = now()`,
      [
        input.tenantId,
        input.spaceId,
        deterministicUuid(input.ownerUserId),
        deterministicUuid(input.recipientUserId),
        Boolean(input.ownerShareEnabled),
        Boolean(input.recipientAssistantEnabled),
        toNullableDate(input.revokedAt),
      ]
    );
  }

  // ---- Tenant Entitlements ----
  async function getTenantEntitlement(tenantId) {
    if (!usePg) {
      const e = mem.entitlements.get(tenantId);
      return e ? clone(e) : null;
    }
    const res = await pool.query(
      `SELECT * FROM public.tenant_entitlements WHERE tenant_id = $1 LIMIT 1`,
      [tenantId]
    );
    if (res.rowCount === 0) return null;
    const r = res.rows[0];
    return {
      tenantId: r.tenant_id,
      planTier: r.plan_tier,
      featuresJson: r.features_json ?? {},
      monthlyComputeBudgetMicrocents: Number(r.monthly_compute_budget_microcents ?? 0),
      updatedAt: toDate(r.updated_at),
    };
  }

  async function upsertTenantEntitlement({
    tenantId,
    planTier,
    featuresJson = null,
    monthlyComputeBudgetMicrocents = 0,
  }) {
    const resolvedFeatures = featuresJson ?? {
      core_spaces: true,
      serverless_notebooks: planTier === 'pro' || planTier === 'enterprise',
      nvidia_auto_ontology: planTier === 'enterprise',
    };
    if (!usePg) {
      const record = {
        tenantId,
        planTier,
        featuresJson: clone(resolvedFeatures),
        monthlyComputeBudgetMicrocents,
        updatedAt: new Date(),
      };
      mem.entitlements.set(tenantId, record);
      return clone(record);
    }
    const res = await pool.query(
      `INSERT INTO public.tenant_entitlements (
         tenant_id, plan_tier, features_json, monthly_compute_budget_microcents
       ) VALUES ($1, $2, $3::jsonb, $4)
       ON CONFLICT (tenant_id) DO UPDATE SET
         plan_tier = EXCLUDED.plan_tier,
         features_json = EXCLUDED.features_json,
         monthly_compute_budget_microcents = EXCLUDED.monthly_compute_budget_microcents,
         updated_at = now()
       RETURNING *`,
      [tenantId, planTier, JSON.stringify(resolvedFeatures), monthlyComputeBudgetMicrocents]
    );
    const r = res.rows[0];
    return {
      tenantId: r.tenant_id,
      planTier: r.plan_tier,
      featuresJson: r.features_json ?? {},
      monthlyComputeBudgetMicrocents: Number(r.monthly_compute_budget_microcents ?? 0),
      updatedAt: toDate(r.updated_at),
    };
  }

  return {
    createRun,
    getRun,
    updateRunStatus,
    enqueueTransitions,
    claimNextTransition,
    completeTransitionFenced,
    listRunJoinSiblings,
    ensureJoinTransition,
    sweepExpired,
    getBlock,
    listBlocks,
    initBlockOrPinVersion,
    applyBlockPatchCas,
    mutateBlockCas,
    appendSpaceEvent,
    listSpaceEventsAfter,
    getCompactedHorizonSeq,
    pruneOldSpaceEvents,
    getLatestEventSeq,
    recordUsageMetrics,
    createConfirmation,
    consumeConfirmation,
    rejectConfirmation,
    queryAssetCatalog,
    upsertAssetCatalog,
    listBoardLineage,
    recordBoardLineage,
    getSpaceMembership,
    setSpaceMember,
    listCardPermissions,
    setCardPermission,
    getContextGrant,
    upsertContextGrant,
    getTenantEntitlement,
    upsertTenantEntitlement,
    listUsageLedger: () => clone(mem.usageLedger),
  };
}
