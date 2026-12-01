import crypto from 'node:crypto';
import {
  CONTRIBUTOR_ROLES,
  V3StoreError,
  filterDocumentForRole,
  normalizeActor,
  nowIso,
  shortId,
} from './shared.js';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024; // 5 MiB per file
export const MAX_SPACE_ATTACHMENT_BYTES = 25 * 1024 * 1024; // 25 MiB per Space
export const SIGNED_URL_TTL_SECONDS = 300; // 5 minutes

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'text/csv',
]);

const BLOCKED_ACTIVE_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'application/x-msdownload',
  'application/x-sh',
]);

// Ephemeral fallback secret per process when ATTACHMENT_SIGNING_SECRET is not configured.
const PROCESS_EPHEMERAL_SECRET = crypto.randomBytes(32).toString('hex');

function getSigningSecret() {
  const configured = process.env.ATTACHMENT_SIGNING_SECRET;
  if (typeof configured === 'string' && configured.trim().length >= 16) {
    return configured.trim();
  }
  return PROCESS_EPHEMERAL_SECRET;
}

export function sanitizeFilename(rawName) {
  const base = String(rawName || 'attachment')
    .replace(/[/\\]+/g, '_')
    .replace(/[^a-zA-Z0-9._ -]/g, '_')
    .trim()
    .slice(0, 120);
  return base || 'attachment';
}

/**
 * Verifies magic bytes match declared safe MIME type and rejects active SVG/HTML/JS content.
 */
export function verifyAttachmentBytes(buffer, declaredMime) {
  const mime = String(declaredMime || '').toLowerCase().split(';')[0].trim();
  if (!mime || BLOCKED_ACTIVE_MIMES.has(mime) || !ALLOWED_ATTACHMENT_MIMES.has(mime)) {
    throw new V3StoreError(
      400,
      'UNSUPPORTED_ATTACHMENT_TYPE',
      `File type "${mime || 'unknown'}" is not allowed. Allowed types: PNG, JPEG, WEBP, GIF, PDF, TXT, CSV.`
    );
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new V3StoreError(400, 'EMPTY_ATTACHMENT', 'Attachment file cannot be empty.');
  }
  if (buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new V3StoreError(
      413,
      'ATTACHMENT_TOO_LARGE',
      `Attachment exceeds the ${Math.round(MAX_ATTACHMENT_BYTES / (1024 * 1024))} MiB file limit.`
    );
  }

  // Active-content sniffing (blocks HTML/SVG/script smuggling even if MIME claims text/plain or image/png)
  const headText = buffer.subarray(0, 512).toString('utf8').trimStart().toLowerCase();
  if (
    headText.startsWith('<svg') ||
    headText.startsWith('<!doctype html') ||
    headText.startsWith('<html') ||
    headText.includes('<script')
  ) {
    throw new V3StoreError(
      400,
      'ACTIVE_CONTENT_BLOCKED',
      'Active HTML, SVG, or script attachments are not allowed.'
    );
  }

  if (mime === 'image/png') {
    const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(sig)) {
      throw new V3StoreError(400, 'INVALID_FILE_SIGNATURE', 'File content does not match PNG signature.');
    }
  } else if (mime === 'image/jpeg') {
    if (buffer.length < 3 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw new V3StoreError(400, 'INVALID_FILE_SIGNATURE', 'File content does not match JPEG signature.');
    }
  } else if (mime === 'image/gif') {
    const hdr = buffer.subarray(0, 6).toString('ascii');
    if (hdr !== 'GIF87a' && hdr !== 'GIF89a') {
      throw new V3StoreError(400, 'INVALID_FILE_SIGNATURE', 'File content does not match GIF signature.');
    }
  } else if (mime === 'image/webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      throw new V3StoreError(400, 'INVALID_FILE_SIGNATURE', 'File content does not match WEBP signature.');
    }
  } else if (mime === 'application/pdf') {
    if (buffer.subarray(0, 5).toString('ascii') !== '%PDF-') {
      throw new V3StoreError(400, 'INVALID_FILE_SIGNATURE', 'File content does not match PDF signature.');
    }
  }

  return mime;
}

export function signAttachmentToken(payload, ttlSeconds = SIGNED_URL_TTL_SECONDS, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + Math.max(1, Math.min(Number(ttlSeconds) || SIGNED_URL_TTL_SECONDS, 600));
  const body = Buffer.from(JSON.stringify({ ...payload, exp })).toString('base64url');
  const mac = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  return { token: `${body}.${mac}`, expiresAt: new Date(exp * 1000).toISOString() };
}

export function verifyAttachmentToken(token, nowMs = Date.now()) {
  if (typeof token !== 'string' || !token.includes('.')) {
    throw new V3StoreError(403, 'INVALID_ATTACHMENT_TOKEN', 'Attachment link is invalid.');
  }
  const [body, sig] = token.split('.');
  if (!body || !sig) {
    throw new V3StoreError(403, 'INVALID_ATTACHMENT_TOKEN', 'Attachment link is invalid.');
  }
  const expected = crypto.createHmac('sha256', getSigningSecret()).update(body).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    throw new V3StoreError(403, 'INVALID_ATTACHMENT_TOKEN', 'Attachment link signature verification failed.');
  }
  let parsed;
  try {
    parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new V3StoreError(403, 'INVALID_ATTACHMENT_TOKEN', 'Attachment link payload is malformed.');
  }
  if (!parsed?.exp || Math.floor(nowMs / 1000) > parsed.exp) {
    throw new V3StoreError(403, 'ATTACHMENT_TOKEN_EXPIRED', 'Attachment link has expired.');
  }
  return parsed;
}

function serializeAttachmentMeta(att) {
  return {
    id: att.id,
    spaceId: att.spaceId,
    entityId: att.entityId,
    recordId: att.recordId,
    fieldId: att.fieldId,
    filename: att.filename,
    mimeType: att.mimeType,
    sizeBytes: att.sizeBytes,
    sha256: att.sha256,
    status: att.status,
    isInlinePreviewable: att.mimeType.startsWith('image/'),
    uploadedBy: att.uploadedBy,
    createdAt: att.createdAt,
  };
}

export function createMemoryAttachmentsDomain(ctx) {
  const attachmentsById = new Map();

  function findRecord(spaceId, recordId) {
    const spaceRecords = ctx.recordsBySpace.get(spaceId);
    if (!spaceRecords) return null;
    for (const [entityId, map] of spaceRecords.entries()) {
      const rec = map.get(recordId);
      if (rec && !rec.archived) return { entityId, record: rec };
    }
    return null;
  }

  function getSpaceQuotaUsed(spaceId) {
    let total = 0;
    for (const att of attachmentsById.values()) {
      if (att.spaceId === spaceId && att.status !== 'deleted') total += att.sizeBytes;
    }
    return total;
  }

  return {
    async listRecordAttachments(rawActor, spaceId, recordId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      const rec = findRecord(spaceId, recordId);
      if (!rec) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[rec.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const items = [...attachmentsById.values()]
        .filter((a) => a.spaceId === spaceId && a.recordId === recordId && a.status === 'ready')
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .map((att) => {
          const { token, expiresAt } = signAttachmentToken({
            attachmentId: att.id,
            spaceId,
            actorId: actor.id,
          });
          return {
            ...serializeAttachmentMeta(att),
            signedUrl: `/api/v3/attachments/signed/${token}`,
            signedUrlExpiresAt: expiresAt,
          };
        });
      return { attachments: items, spaceQuotaUsedBytes: getSpaceQuotaUsed(spaceId), spaceQuotaMaxBytes: MAX_SPACE_ATTACHMENT_BYTES };
    },

    async uploadRecordAttachment(rawActor, spaceId, { recordId, fieldId = 'attachments', filename, mimeType, contentBase64 } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot upload attachments.');
      }
      const rec = findRecord(spaceId, recordId);
      if (!rec) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[rec.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }
      if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
        throw new V3StoreError(400, 'EMPTY_ATTACHMENT', 'contentBase64 is required.');
      }

      const cleanedBase64 = contentBase64.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(cleanedBase64, 'base64');
      const verifiedMime = verifyAttachmentBytes(buffer, mimeType);

      const used = getSpaceQuotaUsed(spaceId);
      if (used + buffer.length > MAX_SPACE_ATTACHMENT_BYTES) {
        throw new V3StoreError(413, 'SPACE_QUOTA_EXCEEDED', 'This Space has reached its 25 MiB attachment quota.');
      }

      const id = shortId('att');
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const att = {
        id,
        spaceId,
        entityId: rec.entityId,
        recordId,
        fieldId: String(fieldId || 'attachments'),
        filename: sanitizeFilename(filename),
        mimeType: verifiedMime,
        sizeBytes: buffer.length,
        sha256,
        storageKey: `${spaceId}/${recordId}/${id}`,
        contentBase64: buffer.toString('base64'),
        status: 'ready',
        uploadedBy: actor.id,
        createdAt: nowIso(),
        deletedAt: null,
      };
      attachmentsById.set(id, att);
      ctx.writeAudit(spaceId, actor.id, 'attachment.uploaded', 'record', recordId, {
        attachmentId: id,
        filename: att.filename,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
      });

      const { token, expiresAt } = signAttachmentToken({ attachmentId: id, spaceId, actorId: actor.id });
      return {
        attachment: {
          ...serializeAttachmentMeta(att),
          signedUrl: `/api/v3/attachments/signed/${token}`,
          signedUrlExpiresAt: expiresAt,
        },
      };
    },

    async getAttachmentSignedUrl(rawActor, spaceId, attachmentId, { ttlSeconds = SIGNED_URL_TTL_SECONDS } = {}) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      const att = attachmentsById.get(attachmentId);
      if (!att || att.spaceId !== spaceId || att.status !== 'ready') {
        throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
      }
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[att.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this attachment.');
      }
      const { token, expiresAt } = signAttachmentToken({ attachmentId: att.id, spaceId, actorId: actor.id }, ttlSeconds);
      return { signedUrl: `/api/v3/attachments/signed/${token}`, token, expiresAt };
    },

    async resolveSignedAttachmentRead(rawActor, token, { nowMs = Date.now() } = {}) {
      const claims = verifyAttachmentToken(token, nowMs);
      const actor = normalizeActor(rawActor || claims.actorId);
      if (actor.id !== claims.actorId) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Attachment link is bound to a different member.');
      }
      const space = ctx.requireSpace(claims.spaceId);
      const member = ctx.requireMembership(space, actor);
      const att = attachmentsById.get(claims.attachmentId);
      if (!att || att.spaceId !== claims.spaceId || att.status !== 'ready') {
        throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found or deleted.');
      }
      const filteredDoc = filterDocumentForRole(ctx.getPublishedRevision(space).document, member.role);
      if (!filteredDoc.entities?.[att.entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You no longer have access to this attachment.');
      }
      return {
        buffer: Buffer.from(att.contentBase64, 'base64'),
        mimeType: att.mimeType,
        filename: att.filename,
        isInlinePreviewable: att.mimeType.startsWith('image/'),
      };
    },

    async deleteRecordAttachment(rawActor, spaceId, attachmentId) {
      const actor = normalizeActor(rawActor);
      const space = ctx.requireSpace(spaceId);
      const member = ctx.requireMembership(space, actor);
      if (!CONTRIBUTOR_ROLES.has(member.role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot delete attachments.');
      }
      const att = attachmentsById.get(attachmentId);
      if (!att || att.spaceId !== spaceId || att.status === 'deleted') {
        throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
      }
      att.status = 'deleted';
      att.contentBase64 = null;
      att.deletedAt = nowIso();
      ctx.writeAudit(spaceId, actor.id, 'attachment.deleted', 'record', att.recordId, { attachmentId });
      return { deleted: true, attachmentId };
    },
  };
}

export function createPostgresAttachmentsDomain(ctx) {
  return {
    async listRecordAttachments(rawActor, spaceId, recordId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records WHERE space_id = $1 AND id = $2 AND archived = false`,
        [spaceId, recordId]
      );
      if (!recRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      if (!filteredDoc.entities?.[recRes.rows[0].entity_id]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }

      const { rows } = await ctx.pool.query(
        `SELECT id, space_id, entity_id, record_id, field_id, filename, mime_type, size_bytes, sha256, status, uploaded_by, created_at
         FROM public.space_record_attachments
         WHERE space_id = $1 AND record_id = $2 AND status = 'ready'
         ORDER BY created_at DESC`,
        [spaceId, recordId]
      );
      const quotaRes = await ctx.pool.query(
        `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used_bytes
         FROM public.space_record_attachments
         WHERE space_id = $1 AND status <> 'deleted'`,
        [spaceId]
      );

      return {
        attachments: rows.map((r) => {
          const { token, expiresAt } = signAttachmentToken({ attachmentId: r.id, spaceId, actorId: actor.id });
          return {
            id: r.id,
            spaceId: r.space_id,
            entityId: r.entity_id,
            recordId: r.record_id,
            fieldId: r.field_id,
            filename: r.filename,
            mimeType: r.mime_type,
            sizeBytes: Number(r.size_bytes),
            sha256: r.sha256,
            status: r.status,
            isInlinePreviewable: String(r.mime_type).startsWith('image/'),
            uploadedBy: r.uploaded_by,
            createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
            signedUrl: `/api/v3/attachments/signed/${token}`,
            signedUrlExpiresAt: expiresAt,
          };
        }),
        spaceQuotaUsedBytes: Number(quotaRes.rows[0]?.used_bytes || 0),
        spaceQuotaMaxBytes: MAX_SPACE_ATTACHMENT_BYTES,
      };
    },

    async uploadRecordAttachment(rawActor, spaceId, { recordId, fieldId = 'attachments', filename, mimeType, contentBase64 } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot upload attachments.');
      }
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const recRes = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_records WHERE space_id = $1 AND id = $2 AND archived = false`,
        [spaceId, recordId]
      );
      if (!recRes.rows.length) throw new V3StoreError(404, 'RECORD_NOT_FOUND', 'Record not found.');
      const entityId = recRes.rows[0].entity_id;
      if (!filteredDoc.entities?.[entityId]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this record.');
      }
      if (typeof contentBase64 !== 'string' || !contentBase64.trim()) {
        throw new V3StoreError(400, 'EMPTY_ATTACHMENT', 'contentBase64 is required.');
      }

      const cleanedBase64 = contentBase64.replace(/^data:[^;]+;base64,/, '');
      const buffer = Buffer.from(cleanedBase64, 'base64');
      const verifiedMime = verifyAttachmentBytes(buffer, mimeType);

      const quotaRes = await ctx.pool.query(
        `SELECT COALESCE(SUM(size_bytes), 0)::bigint AS used_bytes
         FROM public.space_record_attachments
         WHERE space_id = $1 AND status <> 'deleted'`,
        [spaceId]
      );
      if (Number(quotaRes.rows[0]?.used_bytes || 0) + buffer.length > MAX_SPACE_ATTACHMENT_BYTES) {
        throw new V3StoreError(413, 'SPACE_QUOTA_EXCEEDED', 'This Space has reached its 25 MiB attachment quota.');
      }

      const id = shortId('att');
      const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
      const safeName = sanitizeFilename(filename);
      const storageKey = `${spaceId}/${recordId}/${id}`;

      const { rows } = await ctx.pool.query(
        `INSERT INTO public.space_record_attachments
           (id, tenant_id, space_id, entity_id, record_id, field_id, filename, mime_type, size_bytes, sha256, storage_key, content_base64, status, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, 'ready', $13::uuid)
         RETURNING id, space_id, entity_id, record_id, field_id, filename, mime_type, size_bytes, sha256, status, uploaded_by, created_at`,
        [id, spaceRow.tenant_id, spaceId, entityId, recordId, String(fieldId || 'attachments'), safeName, verifiedMime, buffer.length, sha256, storageKey, buffer.toString('base64'), actor.uuid]
      );
      const r = rows[0];
      const { token, expiresAt } = signAttachmentToken({ attachmentId: r.id, spaceId, actorId: actor.id });
      return {
        attachment: {
          id: r.id,
          spaceId: r.space_id,
          entityId: r.entity_id,
          recordId: r.record_id,
          fieldId: r.field_id,
          filename: r.filename,
          mimeType: r.mime_type,
          sizeBytes: Number(r.size_bytes),
          sha256: r.sha256,
          status: r.status,
          isInlinePreviewable: String(r.mime_type).startsWith('image/'),
          uploadedBy: r.uploaded_by,
          createdAt: r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at,
          signedUrl: `/api/v3/attachments/signed/${token}`,
          signedUrlExpiresAt: expiresAt,
        },
      };
    },

    async getAttachmentSignedUrl(rawActor, spaceId, attachmentId, { ttlSeconds = SIGNED_URL_TTL_SECONDS } = {}) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const { rows } = await ctx.pool.query(
        `SELECT id, entity_id FROM public.space_record_attachments
         WHERE space_id = $1 AND id = $2 AND status = 'ready'`,
        [spaceId, attachmentId]
      );
      if (!rows.length) throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
      if (!filteredDoc.entities?.[rows[0].entity_id]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You do not have access to this attachment.');
      }
      const { token, expiresAt } = signAttachmentToken({ attachmentId, spaceId, actorId: actor.id }, ttlSeconds);
      return { signedUrl: `/api/v3/attachments/signed/${token}`, token, expiresAt };
    },

    async resolveSignedAttachmentRead(rawActor, token, { nowMs = Date.now() } = {}) {
      const claims = verifyAttachmentToken(token, nowMs);
      const actor = ctx.normalizeActor(rawActor || claims.actorId);
      if (actor.id !== claims.actorId) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Attachment link is bound to a different member.');
      }
      const spaceRow = await ctx.loadSpaceWithRole(actor, claims.spaceId);
      const revRow = await ctx.loadRevisionDoc(spaceRow.published_revision_id);
      const filteredDoc = filterDocumentForRole(revRow?.document_json || {}, spaceRow.member_role);

      const { rows } = await ctx.pool.query(
        `SELECT entity_id, filename, mime_type, content_base64
         FROM public.space_record_attachments
         WHERE space_id = $1 AND id = $2 AND status = 'ready'`,
        [claims.spaceId, claims.attachmentId]
      );
      if (!rows.length || !rows[0].content_base64) {
        throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found or deleted.');
      }
      if (!filteredDoc.entities?.[rows[0].entity_id]) {
        throw new V3StoreError(403, 'FORBIDDEN', 'You no longer have access to this attachment.');
      }
      return {
        buffer: Buffer.from(rows[0].content_base64, 'base64'),
        mimeType: rows[0].mime_type,
        filename: rows[0].filename,
        isInlinePreviewable: String(rows[0].mime_type).startsWith('image/'),
      };
    },

    async deleteRecordAttachment(rawActor, spaceId, attachmentId) {
      const actor = ctx.normalizeActor(rawActor);
      const spaceRow = await ctx.loadSpaceWithRole(actor, spaceId);
      if (!CONTRIBUTOR_ROLES.has(spaceRow.member_role)) {
        throw new V3StoreError(403, 'FORBIDDEN', 'Viewers cannot delete attachments.');
      }
      const { rowCount } = await ctx.pool.query(
        `UPDATE public.space_record_attachments
         SET status = 'deleted', content_base64 = NULL, deleted_at = now()
         WHERE space_id = $1 AND id = $2 AND status <> 'deleted'`,
        [spaceId, attachmentId]
      );
      if (!rowCount) throw new V3StoreError(404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found.');
      return { deleted: true, attachmentId };
    },
  };
}
