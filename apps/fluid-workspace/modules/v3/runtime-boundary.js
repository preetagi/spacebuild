import crypto from 'node:crypto';
import { SpaceBlockSchema, VALID_BLOCK_TYPES } from '@space-mango/spec';
import { V3StoreError } from './store/shared.js';

export const BOUNDARY_LIMITS = {
  MAX_SNAPSHOT_BYTES: 5 * 1024 * 1024, // 5 MiB
  MAX_OUTPUT_BYTES: 1024 * 1024, // 1 MiB
  MAX_PROPOSED_BLOCKS: 12,
};

const FORBIDDEN_RAW_PATTERNS = [
  /<script\b/i,
  /javascript:/i,
  /onerror\s*=/i,
  /onload\s*=/i,
  /<iframe\b/i,
];

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function computeDiffHash(diffObj) {
  return crypto.createHash('sha256').update(canonicalJson(diffObj)).digest('hex');
}

function assertNoExecutableMarkup(value, pathLabel = 'output') {
  if (typeof value === 'string') {
    for (const pat of FORBIDDEN_RAW_PATTERNS) {
      if (pat.test(value)) {
        throw new V3StoreError(
          400,
          'UNSAFE_RUNTIME_OUTPUT',
          `Runtime output at "${pathLabel}" contains forbidden executable HTML/JS.`
        );
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => assertNoExecutableMarkup(item, `${pathLabel}[${idx}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      assertNoExecutableMarkup(v, `${pathLabel}.${k}`);
    }
  }
}

/**
 * Builds a role-filtered, revision-bound JSON snapshot for Python execution.
 * Enforces the 5 MiB ceiling and strips any restricted/private entity records.
 */
export function buildAuthorizedSnapshot({ spaceId, revisionId, filteredDocument, recordsByEntity = {} }) {
  const allowedEntities = {};
  const allowedRecords = {};

  for (const [entityId, entityDef] of Object.entries(filteredDocument?.entities || {})) {
    allowedEntities[entityId] = {
      id: entityId,
      label: entityDef.label,
      fields: entityDef.fields || {},
    };
    const allowedFieldIds = new Set(Object.keys(entityDef.fields || {}));
    const rawList = Array.isArray(recordsByEntity[entityId]) ? recordsByEntity[entityId] : [];
    allowedRecords[entityId] = rawList
      .filter((r) => r && !r.archived)
      .map((r) => {
        const filteredValues = {};
        for (const fid of allowedFieldIds) {
          if (r.values && Object.prototype.hasOwnProperty.call(r.values, fid)) {
            filteredValues[fid] = r.values[fid];
          }
        }
        return {
          id: r.id,
          values: filteredValues,
          record_version: r.record_version,
          created_at: r.created_at,
          updated_at: r.updated_at,
        };
      });
  }

  const snapshot = {
    schemaVersion: 1,
    spaceId,
    baseRevisionId: revisionId,
    entities: allowedEntities,
    records: allowedRecords,
  };

  const serialized = JSON.stringify(snapshot);
  const bytes = Buffer.byteLength(serialized, 'utf8');
  if (bytes > BOUNDARY_LIMITS.MAX_SNAPSHOT_BYTES) {
    throw new V3StoreError(
      413,
      'SNAPSHOT_TOO_LARGE',
      `Authorized snapshot (${bytes} bytes) exceeds 5 MiB runtime ceiling.`
    );
  }

  const sha256 = crypto.createHash('sha256').update(serialized).digest('hex');
  return { snapshot, sha256, bytes };
}

/**
 * Validates Python sandbox output against canonical @space-mango/spec SpaceBlockSchema,
 * verifies revision freshness, rejects raw HTML/JS/custom-widget injection and invalid
 * entity/field references, and returns an exact-diff SHA-256 hash for approval binding.
 */
export function validateRuntimeOutput(rawOutput, { document, baseRevisionId, currentRevisionId }) {
  if (baseRevisionId && currentRevisionId && baseRevisionId !== currentRevisionId) {
    throw new V3StoreError(
      409,
      'STALE_REVISION',
      'Space revision changed before runtime output could be applied. Re-run against the latest revision.'
    );
  }
  if (!rawOutput || typeof rawOutput !== 'object' || Array.isArray(rawOutput)) {
    throw new V3StoreError(400, 'MALFORMED_RUNTIME_OUTPUT', 'Python run(snapshot) must return a JSON object.');
  }

  const outputBytes = Buffer.byteLength(JSON.stringify(rawOutput), 'utf8');
  if (outputBytes > BOUNDARY_LIMITS.MAX_OUTPUT_BYTES) {
    throw new V3StoreError(413, 'OUTPUT_LIMIT_EXCEEDED', 'Runtime output exceeds 1 MiB ceiling.');
  }

  assertNoExecutableMarkup(rawOutput);

  const summary = typeof rawOutput.summary === 'string' ? rawOutput.summary.slice(0, 1000) : '';
  const proposedBlocks = Array.isArray(rawOutput.blocks) ? rawOutput.blocks : [];
  if (proposedBlocks.length > BOUNDARY_LIMITS.MAX_PROPOSED_BLOCKS) {
    throw new V3StoreError(400, 'TOO_MANY_BLOCKS', `Runtime may emit at most ${BOUNDARY_LIMITS.MAX_PROPOSED_BLOCKS} blocks.`);
  }

  const entityDefs = document?.entities || {};
  const validatedBlocks = [];

  for (let i = 0; i < proposedBlocks.length; i++) {
    const blk = proposedBlocks[i];
    if (!blk || typeof blk !== 'object') {
      throw new V3StoreError(400, 'INVALID_RUNTIME_BLOCK', `Block at index ${i} must be an object.`);
    }
    if (!VALID_BLOCK_TYPES.includes(blk.type)) {
      throw new V3StoreError(400, 'UNKNOWN_BLOCK_TYPE', `Runtime emitted unsupported block type "${blk.type}".`);
    }
    if (blk.type === 'custom-widget') {
      throw new V3StoreError(400, 'UNSAFE_RUNTIME_BLOCK', 'Python runtime cannot emit raw custom-widget blocks.');
    }

    const parsed = SpaceBlockSchema.safeParse(blk);
    if (!parsed.success) {
      throw new V3StoreError(
        400,
        'INVALID_RUNTIME_BLOCK',
        `Block "${blk.id || i}" failed SpaceBlockSchema validation: ${parsed.error.issues[0]?.message || 'invalid schema'}`
      );
    }

    const props = parsed.data.props || {};
    if (typeof props.entityId === 'string' && !entityDefs[props.entityId]) {
      throw new V3StoreError(
        400,
        'INVALID_ENTITY_REF',
        `Block "${parsed.data.id}" references unknown entityId "${props.entityId}".`
      );
    }
    if (typeof props.entityId === 'string' && entityDefs[props.entityId]) {
      const fields = entityDefs[props.entityId].fields || {};
      const fieldRefs = [];
      for (const [k, v] of Object.entries(props)) {
        if ((k === 'fieldId' || k.endsWith('FieldId')) && typeof v === 'string' && v.length > 0) {
          fieldRefs.push(v);
        } else if ((k === 'fieldIds' || k.endsWith('FieldIds')) && Array.isArray(v)) {
          for (const item of v) {
            if (typeof item === 'string' && item.length > 0) fieldRefs.push(item);
          }
        }
      }
      for (const fid of fieldRefs) {
        if (!fields[fid]) {
          throw new V3StoreError(
            400,
            'INVALID_FIELD_REF',
            `Block "${parsed.data.id}" references unknown field "${fid}" on entity "${props.entityId}".`
          );
        }
      }
    }

    validatedBlocks.push(parsed.data);
  }

  const diff = {
    baseRevisionId: currentRevisionId || baseRevisionId,
    summary,
    blocks: validatedBlocks,
    metrics: Array.isArray(rawOutput.metrics) ? rawOutput.metrics.slice(0, 12) : [],
  };
  const diffHash = computeDiffHash(diff);
  return { diff, diffHash, outputBytes };
}
