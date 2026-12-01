import { buildAuthorizedSnapshot, validateRuntimeOutput } from './runtime-boundary.js';
import { executePythonSandbox } from './runtime-sandbox.js';
import { V3StoreError, hashToken, shortId } from './store/shared.js';

const ATTACHMENT_UPLOAD_MAX_BODY_BYTES = 8 * 1024 * 1024; // Accommodates 5 MiB base64 payload

/**
 * Handles all V4.2 / Wave 5 & Wave 6 Space Mango API routes:
 * - #7 Relations (`/api/v3/spaces/:spaceId/relations`)
 * - #8 Private Attachments (`/api/v3/spaces/:spaceId/attachments`, `/api/v3/attachments/signed/:token`)
 * - #10 Recurrence & Reminders (`/api/v3/spaces/:spaceId/calendar/*`, `/api/v3/spaces/:spaceId/reminders`)
 * - #13 Record Activity & Comments (`/api/v3/spaces/:spaceId/records/:recordId/activity`, `/comments`)
 * - #15 Spaced Review (`/api/v3/spaces/:spaceId/reviews/*`)
 * - #16 Durable Time Tracking (`/api/v3/spaces/:spaceId/time-sessions/*`)
 * - #17-#20 App-Private Python Runtime (`/api/v3/spaces/:spaceId/runtime/*`, Owner/Editor only)
 */
export async function handleV3ExtensionRoutes({
  req,
  res,
  method,
  pathname,
  url,
  actor,
  store,
  matchPath,
  readJsonBody,
  sendJson,
}) {
  let params;

  // =========================================================================
  // #7 Relations
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/relations');
  if (params && method === 'GET') {
    const result = await store.listRecordLinks(actor, params.spaceId, {
      sourceRecordId: url.searchParams.get('sourceRecordId') || null,
      targetRecordId: url.searchParams.get('targetRecordId') || null,
      fieldId: url.searchParams.get('fieldId') || null,
      limit: url.searchParams.get('limit') || 50,
    });
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.createRecordLink(actor, params.spaceId, body);
    sendJson(res, result.deduplicated ? 200 : 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/relations/:linkId');
  if (params && method === 'DELETE') {
    const result = await store.deleteRecordLink(actor, params.spaceId, params.linkId);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #8 Private Attachments & Short-Lived Signed Reads
  // =========================================================================
  params = matchPath(pathname, '/api/v3/attachments/signed/:token');
  if (params && method === 'GET') {
    const data = await store.resolveSignedAttachmentRead(actor, params.token);
    const safeFilename = String(data.filename || 'attachment').replace(/["\r\n]/g, '');
    const disposition = data.isInlinePreviewable
      ? `inline; filename="${safeFilename}"`
      : `attachment; filename="${safeFilename}"`;
    res.writeHead(200, {
      'Content-Type': data.mimeType,
      'Content-Length': data.buffer.length,
      'Content-Disposition': disposition,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store, max-age=0',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    res.end(data.buffer);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/records/:recordId/attachments');
  if (params && method === 'GET') {
    const result = await store.listRecordAttachments(actor, params.spaceId, params.recordId);
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req, ATTACHMENT_UPLOAD_MAX_BODY_BYTES);
    const result = await store.uploadRecordAttachment(actor, params.spaceId, {
      ...body,
      recordId: params.recordId,
    });
    sendJson(res, 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/attachments/:attachmentId');
  if (params && method === 'DELETE') {
    const result = await store.deleteRecordAttachment(actor, params.spaceId, params.attachmentId);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/attachments/:attachmentId/sign');
  if (params && method === 'POST') {
    const result = await store.getAttachmentSignedUrl(actor, params.spaceId, params.attachmentId);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #10 Recurrence & Opt-In Reminders
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/calendar/rules');
  if (params && method === 'GET') {
    const result = await store.listCalendarOccurrences(actor, params.spaceId, {
      rangeStartUtc: url.searchParams.get('rangeStartUtc') || undefined,
      rangeEndUtc: url.searchParams.get('rangeEndUtc') || undefined,
      entityId: url.searchParams.get('entityId') || null,
    });
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.upsertCalendarRule(actor, params.spaceId, body);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reminders');
  if (params && method === 'GET') {
    const result = await store.listReminders(actor, params.spaceId);
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.scheduleReminder(actor, params.spaceId, body);
    sendJson(res, result.deduplicated ? 200 : 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reminders/:reminderId');
  if (params && method === 'DELETE') {
    const result = await store.cancelReminder(actor, params.spaceId, params.reminderId);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #13 Record Activity & Append-Only Comments
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/records/:recordId/activity');
  if (params && method === 'GET') {
    const result = await store.listRecordActivity(actor, params.spaceId, params.recordId, {
      cursor: url.searchParams.get('cursor') || null,
      limit: url.searchParams.get('limit') || 20,
    });
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/records/:recordId/comments');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.addRecordComment(actor, params.spaceId, params.recordId, body);
    sendJson(res, 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/comments/:commentId/moderate');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.moderateRecordComment(actor, params.spaceId, params.commentId, body);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #15 Spaced Review
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reviews/due');
  if (params && method === 'GET') {
    const result = await store.listDueReviews(actor, params.spaceId, {
      entityId: url.searchParams.get('entityId') || null,
      asOfUtc: url.searchParams.get('asOfUtc') || null,
      limit: url.searchParams.get('limit') || 20,
      offset: url.searchParams.get('offset') || 0,
    });
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reviews/:recordId/rate');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.rateReviewRecord(actor, params.spaceId, params.recordId, body);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/reviews/:recordId/history');
  if (params && method === 'GET') {
    const result = await store.listReviewHistory(actor, params.spaceId, params.recordId);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #16 Durable Time Tracker
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/time-sessions');
  if (params && method === 'GET') {
    const result = await store.listTimeSessions(actor, params.spaceId, {
      recordId: url.searchParams.get('recordId') || null,
      limit: url.searchParams.get('limit') || 50,
    });
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.startTimeSession(actor, params.spaceId, body);
    sendJson(res, result.deduplicated ? 200 : 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/time-sessions/:sessionId/stop');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.stopTimeSession(actor, params.spaceId, params.sessionId, body);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/time-sessions/:sessionId/correct');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const result = await store.correctTimeSession(actor, params.spaceId, params.sessionId, body);
    sendJson(res, 200, result);
    return true;
  }

  // =========================================================================
  // #17 - #20 App-Private Python Runtime (Owner / Editor ONLY)
  // =========================================================================
  params = matchPath(pathname, '/api/v3/spaces/:spaceId/runtime/artifacts');
  if (params && method === 'GET') {
    const result = await store.listRuntimeArtifacts(actor, params.spaceId);
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    // Explicitly strip any client-supplied space_id; always use server route param
    const { space_id: _ignored1, spaceId: _ignored2, ...safeBody } = body;
    const result = await store.createRuntimeArtifact(actor, params.spaceId, safeBody);
    sendJson(res, 201, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/runtime/runs');
  if (params && method === 'GET') {
    const result = await store.listRuntimeRuns(actor, params.spaceId, {
      limit: url.searchParams.get('limit') || 25,
    });
    sendJson(res, 200, result);
    return true;
  }
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const serverSpaceId = params.spaceId;
    const detail = await store.getSpaceDetail(actor, serverSpaceId);
    const baseRevisionId = detail?.space?.publishedRevisionId || detail?.space?.revisionId || 'rev_1';

    let artifactId = body.artifactId;
    if (!artifactId && typeof body.sourceCode === 'string') {
      const created = await store.createRuntimeArtifact(actor, serverSpaceId, {
        name: body.name || 'Space Script',
        sourceCode: body.sourceCode,
        baseRevisionId,
      });
      artifactId = created.artifact.id;
    }

    const { artifact } = await store.getRuntimeArtifact(actor, serverSpaceId, artifactId);
    const { run, deduplicated } = await store.reserveRuntimeRun(actor, serverSpaceId, {
      artifactId: artifact.id,
      idempotencyKey: body.idempotencyKey || undefined,
      baseRevisionId,
    });
    if (deduplicated) {
      sendJson(res, 200, { run, deduplicated: true });
      return true;
    }

    // Build authorized field-filtered snapshot
    const { snapshot, sha256: snapshotSha256, bytes: snapshotBytes } = buildAuthorizedSnapshot({
      spaceId: serverSpaceId,
      revisionId: baseRevisionId,
      filteredDocument: detail.document,
      recordsByEntity: detail.recordsByEntity || {},
    });

    await store.transitionRuntimeRun(serverSpaceId, run.id, 'running', {
      snapshotSha256,
      snapshotBytes,
    });

    try {
      const execResult = await executePythonSandbox({
        sourceCode: artifact.sourceCode,
        snapshot,
        timeoutMs: body.timeoutMs || 15_000,
        isCancelled: () => store.isRuntimeRunCancelled(serverSpaceId, run.id),
      });

      const latestDetail = await store.getSpaceDetail(actor, serverSpaceId);
      const currentRevisionId = latestDetail?.space?.publishedRevisionId || latestDetail?.space?.revisionId || baseRevisionId;
      const validated = validateRuntimeOutput(execResult.output, {
        document: latestDetail.document,
        baseRevisionId,
        currentRevisionId,
      });

      const approvalToken = shortId('apr');
      const { run: finished } = await store.transitionRuntimeRun(serverSpaceId, run.id, 'succeeded', {
        outputJson: execResult.output,
        diffJson: validated.diff,
        diffHash: validated.diffHash,
        approvalStatus: 'pending',
        approvalTokenHash: hashToken(approvalToken),
      });
      sendJson(res, 201, { run: finished, approvalToken, diff: validated.diff, diffHash: validated.diffHash });
      return true;
    } catch (err) {
      const code = err instanceof V3StoreError ? err.code : 'RUNTIME_EXECUTION_FAILED';
      const terminalStatus =
        code === 'RUNTIME_TIMED_OUT'
          ? 'timed_out'
          : code === 'RUNTIME_CANCELLED'
            ? 'cancelled'
            : 'failed';
      const { run: failedRun } = await store.transitionRuntimeRun(serverSpaceId, run.id, terminalStatus, {
        errorCode: code,
        errorMessage: err?.message || 'Python run failed.',
      });
      sendJson(res, err instanceof V3StoreError ? err.status : 500, {
        error: code,
        message: err?.message || 'Python run failed.',
        run: failedRun,
      });
      return true;
    }
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/runtime/runs/:runId');
  if (params && method === 'GET') {
    const result = await store.getRuntimeRun(actor, params.spaceId, params.runId);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/runtime/runs/:runId/cancel');
  if (params && method === 'POST') {
    const result = await store.requestCancelRuntimeRun(actor, params.spaceId, params.runId);
    sendJson(res, 200, result);
    return true;
  }

  params = matchPath(pathname, '/api/v3/spaces/:spaceId/runtime/runs/:runId/promote');
  if (params && method === 'POST') {
    const body = await readJsonBody(req);
    const { run } = await store.consumeRuntimeApproval(actor, params.spaceId, params.runId, {
      approvalDiffHash: body.diffHash,
      approvalToken: body.approvalToken || null,
    });
    // Promote validated blocks into a new Space draft & publish revision when blocks are present
    const blocks = Array.isArray(run.diffJson?.blocks) ? run.diffJson.blocks : [];
    let promotedRevision = null;
    if (blocks.length > 0 && typeof store.saveDraft === 'function' && typeof store.publishDraft === 'function') {
      const detail = await store.getSpaceDetail(actor, params.spaceId);
      const nextDoc = structuredClone(detail.document);
      const targetCard = nextDoc.cards?.[0];
      const targetView = targetCard?.views?.[0];
      if (targetView) {
        targetView.blocks = [...(targetView.blocks || []), ...blocks];
        await store.saveDraft(actor, params.spaceId, nextDoc);
        const pub = await store.publishDraft(actor, params.spaceId);
        promotedRevision = pub?.revision || pub?.space?.publishedRevisionId || null;
      }
    }
    sendJson(res, 200, { promoted: true, run, promotedRevision });
    return true;
  }

  return false;
}
