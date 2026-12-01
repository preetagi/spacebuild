#!/usr/bin/env node
/**
 * V41-19 Multi-Persona End-to-End API Simulation Harness
 *
 * Executes Track A (Maya <-> Arjun) and Track B (Priya <-> Ravi + RBAC probes)
 * against a live or local Space Mango Fluid Workspace server, recording every
 * HTTP call, latency percentiles (p50/p95), 5xx/4xx counts, RBAC probe results,
 * and per-persona UX/API observations into a structured JSON report.
 *
 * Usage:
 *   node scripts/run-persona-simulation.mjs \
 *     --base-url=https://space-mango-workspace.vercel.app \
 *     --personas=/tmp/spacemango-personas.json \
 *     --report=/tmp/spacemango-persona-report.json
 *   node scripts/run-persona-simulation.mjs --dry-run
 */

import fs from 'node:fs/promises';
import path from 'node:path';

const DEFAULT_BASE_URL = 'https://space-mango-workspace.vercel.app';
const DEFAULT_PERSONAS_PATH = '/tmp/spacemango-personas.json';
const DEFAULT_REPORT_PATH = '/tmp/spacemango-persona-report.json';

function printHelp() {
  console.log(`V41-19 Multi-Persona End-to-End API Simulation Harness

Options:
  --base-url=<url>    Target Space Mango server URL (default: ${DEFAULT_BASE_URL})
  --personas=<path>   Input personas JSON from provision-persona-accounts.mjs (default: ${DEFAULT_PERSONAS_PATH})
  --report=<path>     Output simulation report JSON path (default: ${DEFAULT_REPORT_PATH})
  --dry-run           Validate CLI options and print planned Track A & Track B scenarios without HTTP calls
  --help, -h          Show this help message
`);
}

function parseArgs(argv) {
  const opts = {
    baseUrl: DEFAULT_BASE_URL,
    personas: DEFAULT_PERSONAS_PATH,
    report: DEFAULT_REPORT_PATH,
    dryRun: false,
    help: false,
  };
  for (const arg of argv) {
    if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--help' || arg === '-h') opts.help = true;
    else if (arg.startsWith('--base-url=')) opts.baseUrl = arg.slice('--base-url='.length).replace(/\/$/, '');
    else if (arg.startsWith('--personas=')) opts.personas = arg.slice('--personas='.length);
    else if (arg.startsWith('--report=')) opts.report = arg.slice('--report='.length);
    else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return opts;
}

function assertSafeReportPath(reportPath) {
  const resolvedReport = path.resolve(reportPath);
  const repoRoot = path.resolve(process.cwd());
  if (resolvedReport === repoRoot || resolvedReport.startsWith(`${repoRoot}${path.sep}`)) {
    throw new Error(
      `Refusing to write simulation report inside repository (${resolvedReport}). Use a path outside the repo such as /tmp/spacemango-persona-report.json.`
    );
  }
  return resolvedReport;
}

function redactShareTokenInPath(apiPath) {
  return String(apiPath).replace(/^(\/api\/v3\/share\/)[^/]+(\/.*)?$/, '$1[REDACTED]$2');
}

function percentile(values, p) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function createHarnessContext({ baseUrl, personas }) {
  const httpCalls = [];
  const scenarios = [];
  const rbacProbes = [];
  const observations = {
    maya: { delights: [], friction: [], bugs: [] },
    arjun: { delights: [], friction: [], bugs: [] },
    priya: { delights: [], friction: [], bugs: [] },
    ravi: { delights: [], friction: [], bugs: [] },
  };

  async function callApi({ persona = 'anonymous', method, path: apiPath, body, expectedStatuses = [200, 201] }) {
    const token = persona && persona !== 'anonymous' ? personas[persona]?.accessToken : null;
    const headers = {
      'Content-Type': 'application/json',
      Origin: baseUrl,
      Referer: `${baseUrl}/`,
    };
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const started = performance.now();
    let status = 0;
    let json = null;
    let rawText = '';
    let networkError = null;

    try {
      const res = await fetch(`${baseUrl}${apiPath}`, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(95000),
      });
      status = res.status;
      rawText = await res.text();
      try {
        json = rawText ? JSON.parse(rawText) : null;
      } catch {
        json = { raw: rawText };
      }
    } catch (err) {
      networkError = err instanceof Error ? err.message : String(err);
    }

    const latencyMs = Math.round((performance.now() - started) * 100) / 100;
    const ok = !networkError && expectedStatuses.includes(status);

    const record = {
      method,
      path: redactShareTokenInPath(apiPath),
      persona,
      status,
      latencyMs,
      ok,
      expectedStatuses,
    };
    if (!ok) {
      record.errorBody = networkError || rawText.slice(0, 600);
    }
    httpCalls.push(record);
    return { status, json, rawText, latencyMs, ok, networkError };
  }

  async function runScenario(id, track, persona, name, fn) {
    try {
      const details = await fn();
      scenarios.push({ id, track, persona, name, passed: true, error: null, details: details || null });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      scenarios.push({ id, track, persona, name, passed: false, error: msg, details: null });
      if (observations[persona]) {
        observations[persona].bugs.push(`${id}: ${msg}`);
      }
    }
  }

  function recordRbacProbe({ id, name, method, path: apiPath, expectedStatus, res, details = null }) {
    const passed = res.status === expectedStatus;
    rbacProbes.push({
      id,
      name,
      method,
      path: apiPath,
      expectedStatus,
      actualStatus: res.status,
      passed,
      details,
    });
    if (!passed) {
      observations.ravi.bugs.push(`${id} (${name}) expected ${expectedStatus}, got ${res.status}`);
    } else {
      observations.ravi.delights.push(`${id} (${name}) enforced ${expectedStatus} as expected`);
    }
    return passed;
  }

  return {
    httpCalls,
    scenarios,
    rbacProbes,
    observations,
    callApi,
    runScenario,
    recordRbacProbe,
  };
}

function assertOk(res, label) {
  if (!res.ok) {
    throw new Error(`${label} failed with status ${res.status}: ${res.networkError || res.rawText.slice(0, 300)}`);
  }
}

async function runTrackA(ctx, personas) {
  let mayaSpaceId = null;
  let docId = null;
  let docVersion = 1;
  let shareToken = null;
  let pollId = null;

  await ctx.runScenario('A1', 'Track A', 'maya', 'Create Goa Trip Planner Space with public & private cards', async () => {
    const res = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: '/api/v3/spaces',
      expectedStatuses: [201],
      body: {
        name: 'Goa Trip Planner',
        icon: 'palm-tree',
        theme: 'warm-sand',
        entities: {
          ent_itinerary: {
            slug: 'itinerary',
            label: 'Trip Itinerary',
            fields: {
              fld_title: { slug: 'title', type: 'string', label: 'Activity', required: true },
              fld_day: { slug: 'day', type: 'string', label: 'Day' },
              fld_cost: { slug: 'cost', type: 'currency', label: 'Estimated Cost' },
            },
          },
          ent_private_notes: {
            slug: 'private_notes',
            label: 'Maya Private Budget',
            fields: {
              fld_note: { slug: 'note', type: 'string', label: 'Private Note', required: true },
              fld_limit: { slug: 'limit', type: 'currency', label: 'Max Budget' },
            },
          },
        },
        queries: {
          qry_itinerary_count: { entityId: 'ent_itinerary', aggregate: 'count' },
        },
        cards: [
          {
            id: 'crd_itinerary',
            title: 'Goa Itinerary',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            defaultViewId: 'vw_itinerary',
            views: [
              {
                id: 'vw_itinerary',
                label: 'Activities',
                entityId: 'ent_itinerary',
                blocks: [
                  {
                    id: 'blk_itinerary_table',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_itinerary' },
                  },
                ],
              },
            ],
          },
          {
            id: 'crd_maya_budget',
            title: 'Maya Private Budget',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
            defaultViewId: 'vw_budget',
            views: [
              {
                id: 'vw_budget',
                label: 'Private Budget',
                entityId: 'ent_private_notes',
                blocks: [
                  {
                    id: 'blk_budget_table',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_private_notes' },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    assertOk(res, 'Create Goa Trip Planner');
    mayaSpaceId = res.json?.space?.spaceId || res.json?.space?.id;
    if (!mayaSpaceId) throw new Error('Missing spaceId in createSpace response');
    ctx.observations.maya.delights.push(`Created Space ${mayaSpaceId} in ${res.latencyMs}ms`);
    return { spaceId: mayaSpaceId };
  });

  if (!mayaSpaceId) return;

  await ctx.runScenario('A2', 'Track A', 'maya', 'Create public itinerary & private budget records', async () => {
    const pubRes = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/entities/ent_itinerary/records`,
      expectedStatuses: [201],
      body: { values: { fld_title: 'Sunset Kayaking at Palolem', fld_day: 'Day 1', fld_cost: 45 } },
    });
    assertOk(pubRes, 'Create public itinerary record');

    const privRes = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/entities/ent_private_notes/records`,
      expectedStatuses: [201],
      body: { values: { fld_note: 'Personal emergency cash reserve', fld_limit: 500 } },
    });
    assertOk(privRes, 'Create private budget record');
    return { publicRecordId: pubRes.json?.record?.id, privateRecordId: privRes.json?.record?.id };
  });

  await ctx.runScenario('A3', 'Track A', 'maya', 'Create & edit Living Doc and toggle Living Tiles', async () => {
    const createDoc = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/cards`,
      expectedStatuses: [201],
      body: { kind: 'doc', title: 'Goa Packing & Plan', icon: 'file-text' },
    });
    assertOk(createDoc, 'Create Living Doc card');
    docId = createDoc.json?.doc?.id || createDoc.json?.card?.docId;
    if (!docId) throw new Error('Missing docId in createManualCard response');

    const getDoc = await ctx.callApi({
      persona: 'maya',
      method: 'GET',
      path: `/api/v3/spaces/${mayaSpaceId}/docs/${docId}`,
      expectedStatuses: [200],
    });
    assertOk(getDoc, 'Get Living Doc');
    docVersion = getDoc.json?.record_version ?? 1;

    const patchDoc = await ctx.callApi({
      persona: 'maya',
      method: 'PATCH',
      path: `/api/v3/spaces/${mayaSpaceId}/docs/${docId}`,
      expectedStatuses: [200],
      body: {
        title: 'Goa Packing & Plan (Updated)',
        markdown: '# Goa Packing List\n\n- Sunscreen\n- Swimwear',
        doc_json: {
          type: 'doc',
          content: [
            { type: 'paragraph', text: 'Shared itinerary overview:' },
            {
              type: 'spaceEmbed',
              attrs: { cardId: 'crd_itinerary', entityId: 'ent_itinerary', viewType: 'table' },
            },
          ],
        },
        expectedVersion: docVersion,
      },
    });
    assertOk(patchDoc, 'Patch Living Doc');

    const deskRes = await ctx.callApi({
      persona: 'maya',
      method: 'PATCH',
      path: `/api/v3/spaces/${mayaSpaceId}/desk`,
      expectedStatuses: [200],
      body: {
        openCardIds: ['crd_itinerary'],
        minimizedCardIds: ['crd_maya_budget'],
      },
    });
    assertOk(deskRes, 'Toggle Living Tiles desk state');
    return { docId, newVersion: patchDoc.json?.record_version };
  });

  await ctx.runScenario('A4', 'Track A', 'maya', 'Create Share link & Poll', async () => {
    const shareRes = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/share-links`,
      expectedStatuses: [201],
      body: { access: 'use', remixable: true, expiresInHours: 24 },
    });
    assertOk(shareRes, 'Create share link');
    shareToken = shareRes.json?.token || shareRes.json?.shareLink?.token;
    if (!shareToken) throw new Error('Missing share token');

    const pollRes = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/polls`,
      expectedStatuses: [201],
      body: {
        cardId: 'crd_itinerary',
        question: 'Which beach for Day 2?',
        options: ['Anjuna', 'Palolem', 'Ashwem'],
        allowMultiple: false,
        anonymous: false,
      },
    });
    assertOk(pollRes, 'Create Poll');
    pollId = pollRes.json?.poll?.id;
    if (!pollId) throw new Error('Missing pollId');
    return { shareTokenPrefix: shareToken.slice(0, 8), pollId };
  });

  await ctx.runScenario('A5', 'Track A', 'maya', 'Query Nebula cross-Space briefing & memory principles', async () => {
    const threadRes = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: '/api/v3/nebula/threads',
      expectedStatuses: [201],
      body: { spaceId: mayaSpaceId, title: 'Maya Goa Briefing' },
    });
    assertOk(threadRes, 'Create Nebula thread');
    const threadId = threadRes.json?.thread?.id;
    if (!threadId) throw new Error('Missing threadId');

    const rememberTurn = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: '/api/v3/nebula/turn',
      expectedStatuses: [200, 201],
      body: {
        threadId,
        activeSpaceId: mayaSpaceId,
        content: 'Remember that I prefer beachside hostels in North Goa.',
      },
    });
    assertOk(rememberTurn, 'Nebula remember turn');

    const recallTurn = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: '/api/v3/nebula/turn',
      expectedStatuses: [200, 201],
      body: {
        threadId,
        activeSpaceId: mayaSpaceId,
        content: 'What Goa accommodation preference do you remember for me?',
      },
    });
    assertOk(recallTurn, 'Nebula recall turn');

    const briefingTurn = await ctx.callApi({
      persona: 'maya',
      method: 'POST',
      path: '/api/v3/nebula/turn',
      expectedStatuses: [200, 201],
      body: {
        threadId,
        activeSpaceId: mayaSpaceId,
        content: 'Give me a quick briefing across my spaces.',
      },
    });
    assertOk(briefingTurn, 'Nebula cross-Space briefing turn');

    const principlesRes = await ctx.callApi({
      persona: 'maya',
      method: 'GET',
      path: '/api/v3/memory/principles',
      expectedStatuses: [200],
    });
    assertOk(principlesRes, 'List memory principles');

    const principles = Array.isArray(principlesRes.json?.principles) ? principlesRes.json.principles : [];
    let forgottenId = null;
    let forgetTurnStatus = null;
    if (principles.length > 0) {
      const targetId = principles[0].id;
      const delRes = await ctx.callApi({
        persona: 'maya',
        method: 'DELETE',
        path: `/api/v3/memory/principles/${targetId}`,
        expectedStatuses: [200],
      });
      assertOk(delRes, 'Forget memory principle');
      forgottenId = targetId;
    } else {
      const forgetTurn = await ctx.callApi({
        persona: 'maya',
        method: 'POST',
        path: '/api/v3/nebula/turn',
        expectedStatuses: [200, 201],
        body: {
          threadId,
          activeSpaceId: mayaSpaceId,
          content: 'Forget my North Goa hostel preference.',
        },
      });
      assertOk(forgetTurn, 'Nebula forget turn');
      forgetTurnStatus = forgetTurn.status;
    }

    return {
      threadId,
      rememberStatus: rememberTurn.status,
      recallStatus: recallTurn.status,
      briefingStatus: briefingTurn.status,
      principlesCount: principles.length,
      forgottenId,
      forgetTurnStatus,
    };
  });

  if (!shareToken) return;

  await ctx.runScenario('A6', 'Track A', 'arjun', 'Resolve share link, join Space, vote on Poll, co-edit & react', async () => {
    const resolveRes = await ctx.callApi({
      persona: 'anonymous',
      method: 'POST',
      path: `/api/v3/share/${shareToken}/resolve`,
      expectedStatuses: [200],
      body: {},
    });
    assertOk(resolveRes, 'Resolve share token');
    const resolvedCards = resolveRes.json?.cards || resolveRes.json?.space?.document?.cards || [];
    if (resolvedCards.some((c) => c.id === 'crd_maya_budget')) {
      throw new Error('SECURITY LEAK: Private card crd_maya_budget appeared in share resolve!');
    }

    const joinRes = await ctx.callApi({
      persona: 'arjun',
      method: 'POST',
      path: `/api/v3/share/${shareToken}/join`,
      expectedStatuses: [200],
      body: {},
    });
    assertOk(joinRes, 'Join via share token');

    if (pollId) {
      const voteRes = await ctx.callApi({
        persona: 'arjun',
        method: 'POST',
        path: `/api/v3/spaces/${mayaSpaceId}/polls/${pollId}/vote`,
        expectedStatuses: [200],
        body: { optionIds: ['opt_1'] },
      });
      assertOk(voteRes, 'Vote on Poll');
    }

    const coEditRes = await ctx.callApi({
      persona: 'arjun',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/entities/ent_itinerary/records`,
      expectedStatuses: [201],
      body: { values: { fld_title: 'Scooter Rental in Anjuna', fld_day: 'Day 2', fld_cost: 15 } },
    });
    assertOk(coEditRes, 'Arjun co-edit itinerary record');

    const reactRes = await ctx.callApi({
      persona: 'arjun',
      method: 'POST',
      path: `/api/v3/spaces/${mayaSpaceId}/reactions`,
      expectedStatuses: [201],
      body: { cardId: 'crd_itinerary', emoji: '🎉' },
    });
    assertOk(reactRes, 'Arjun reaction cheer');

    ctx.observations.arjun.delights.push('Joined via share link, voted, co-edited, and reacted smoothly');
    return { coEditRecordId: coEditRes.json?.record?.id };
  });

  await ctx.runScenario('A7', 'Track A', 'arjun', 'Remix ("Make it yours") verifying zero private data leaks', async () => {
    const remixRes = await ctx.callApi({
      persona: 'arjun',
      method: 'POST',
      path: `/api/v3/share/${shareToken}/remix`,
      expectedStatuses: [201],
      body: { name: "Arjun's Goa Remix" },
    });
    assertOk(remixRes, 'Remix Space');
    const remixed = remixRes.json?.space;
    if (!remixed) throw new Error('Missing remixed space payload');
    const remixedCards = remixed.cards || [];
    if (remixedCards.some((c) => c.id === 'crd_maya_budget')) {
      throw new Error('SECURITY LEAK: Private card crd_maya_budget copied into Remix!');
    }
    if (remixed.entities?.ent_private_notes) {
      throw new Error('SECURITY LEAK: Private entity ent_private_notes copied into Remix!');
    }
    return { remixedSpaceId: remixed.spaceId || remixed.id, role: remixed.role };
  });
}

async function runTrackB(ctx, personas) {
  let opsSpaceId = null;
  let opsDocId = null;
  let approveTaskId = null;
  let rejectTaskId = null;

  await ctx.runScenario('B1', 'Track B', 'priya', 'Create Cafe Ops Space with private Margin Card, shared Inventory & Approval Rule', async () => {
    const res = await ctx.callApi({
      persona: 'priya',
      method: 'POST',
      path: '/api/v3/spaces',
      expectedStatuses: [201],
      body: {
        name: 'Cafe Ops',
        icon: 'coffee',
        theme: 'clean-linen',
        entities: {
          ent_inventory: {
            slug: 'inventory',
            label: 'Cafe Inventory',
            fields: {
              fld_item: { slug: 'item', type: 'string', label: 'Item', required: true },
              fld_amount: { slug: 'amount', type: 'currency', label: 'Amount' },
            },
          },
          ent_margins: {
            slug: 'margins',
            label: 'Owner Margins',
            fields: {
              fld_sku: { slug: 'sku', type: 'string', label: 'SKU', required: true },
              fld_margin_pct: { slug: 'margin_pct', type: 'number', label: 'Margin %' },
            },
          },
        },
        approvalRules: [
          {
            id: 'rule_high_value_inventory',
            entityId: 'ent_inventory',
            trigger: ['create', 'update'],
            predicate: { op: 'gt', fieldId: 'fld_amount', value: 500 },
            approverRole: 'owner',
            naturalLanguage: 'Owner approves inventory purchases over $500',
          },
        ],
        queries: {
          qry_inventory_count: { entityId: 'ent_inventory', aggregate: 'count' },
        },
        cards: [
          {
            id: 'crd_inventory',
            title: 'Shared Inventory',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'shape', member: 'use', viewer: 'view' },
            defaultViewId: 'vw_inventory',
            views: [
              {
                id: 'vw_inventory',
                label: 'Stock',
                entityId: 'ent_inventory',
                blocks: [
                  {
                    id: 'blk_inv_table',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_inventory' },
                  },
                ],
              },
            ],
          },
          {
            id: 'crd_margin',
            title: 'Owner Margin Card',
            schemaVersion: 1,
            permissions: { owner: 'shape', editor: 'none', member: 'none', viewer: 'none' },
            defaultViewId: 'vw_margin',
            views: [
              {
                id: 'vw_margin',
                label: 'Margins',
                entityId: 'ent_margins',
                blocks: [
                  {
                    id: 'blk_margin_table',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_margins' },
                  },
                ],
              },
            ],
          },
        ],
      },
    });
    assertOk(res, 'Create Cafe Ops Space');
    opsSpaceId = res.json?.space?.spaceId || res.json?.space?.id;
    if (!opsSpaceId) throw new Error('Missing opsSpaceId');

    const marginSeed = await ctx.callApi({
      persona: 'priya',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/entities/ent_margins/records`,
      expectedStatuses: [201],
      body: { values: { fld_sku: 'Espresso Blend', fld_margin_pct: 68 } },
    });
    assertOk(marginSeed, 'Seed private margin record');
    return { spaceId: opsSpaceId };
  });

  if (!opsSpaceId) return;

  await ctx.runScenario('B2', 'Track B', 'priya', 'Invite Ravi as member & test Draft -> Publish -> Rollback', async () => {
    const ravi = personas.ravi;
    const inviteRes = await ctx.callApi({
      persona: 'priya',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/members`,
      expectedStatuses: [201],
      body: {
        userId: ravi.userId,
        email: ravi.email,
        name: ravi.fullName || 'Ravi Staff',
        role: 'member',
      },
    });
    assertOk(inviteRes, 'Invite Ravi as member');

    const getSpace = await ctx.callApi({
      persona: 'priya',
      method: 'GET',
      path: `/api/v3/spaces/${opsSpaceId}`,
      expectedStatuses: [200],
    });
    assertOk(getSpace, 'Get Space before draft');

    const currentDoc = getSpace.json?.space?.document || getSpace.json?.document || {
      name: 'Cafe Ops',
      cards: getSpace.json?.space?.cards || [],
      entities: getSpace.json?.space?.entities || {},
    };

    const draftRes = await ctx.callApi({
      persona: 'priya',
      method: 'PUT',
      path: `/api/v3/spaces/${opsSpaceId}/draft`,
      expectedStatuses: [200],
      body: { document: { ...currentDoc, name: 'Cafe Ops v2' } },
    });
    assertOk(draftRes, 'Save Draft');

    const publishRes = await ctx.callApi({
      persona: 'priya',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/publish`,
      expectedStatuses: [200],
      body: {},
    });
    assertOk(publishRes, 'Publish Draft');

    const revRes = await ctx.callApi({
      persona: 'priya',
      method: 'GET',
      path: `/api/v3/spaces/${opsSpaceId}/revisions`,
      expectedStatuses: [200],
    });
    assertOk(revRes, 'List Revisions');
    const revisions = revRes.json?.revisions || [];
    let rolledBackTo = null;
    if (revisions.length >= 2) {
      const targetRev = revisions[revisions.length - 1]?.id || revisions[1]?.id;
      if (targetRev) {
        const rbRes = await ctx.callApi({
          persona: 'priya',
          method: 'POST',
          path: `/api/v3/spaces/${opsSpaceId}/rollback`,
          expectedStatuses: [200],
          body: { revisionId: targetRev },
        });
        assertOk(rbRes, 'Rollback Revision');
        rolledBackTo = targetRev;
      }
    }

    // Create a Living Doc embedding the private Margin Card for Ravi's redaction probe
    const createDoc = await ctx.callApi({
      persona: 'priya',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/cards`,
      expectedStatuses: [201],
      body: { kind: 'doc', title: 'Owner Ops Brief', icon: 'file-text' },
    });
    assertOk(createDoc, 'Create Owner Ops Brief doc');
    opsDocId = createDoc.json?.doc?.id || createDoc.json?.card?.docId;
    if (opsDocId) {
      const patchDoc = await ctx.callApi({
        persona: 'priya',
        method: 'PATCH',
        path: `/api/v3/spaces/${opsSpaceId}/docs/${opsDocId}`,
        expectedStatuses: [200],
        body: {
          title: 'Owner Ops Brief',
          markdown: '# Confidential\n\nMargin details embedded.',
          doc_json: {
            type: 'doc',
            content: [
              { type: 'paragraph', text: 'Restricted margin table:' },
              {
                type: 'spaceEmbed',
                attrs: { cardId: 'crd_margin', entityId: 'ent_margins', viewType: 'table' },
              },
              {
                type: 'spaceEmbed',
                attrs: {
                  block: {
                    id: 'blk_margin_embed',
                    schemaVersion: 1,
                    type: 'table',
                    props: { entityId: 'ent_margins' },
                  },
                },
              },
            ],
          },
          expectedVersion: 1,
        },
      });
      assertOk(patchDoc, 'Patch Owner Ops Brief doc');
    }

    return { revisionsCount: revisions.length, rolledBackTo, opsDocId };
  });

  await ctx.runScenario('B3', 'Track B', 'ravi', 'Read shared Inventory & submit normal + high-value pending_approval writes', async () => {
    const listRes = await ctx.callApi({
      persona: 'ravi',
      method: 'GET',
      path: `/api/v3/spaces/${opsSpaceId}/entities/ent_inventory/records`,
      expectedStatuses: [200],
    });
    assertOk(listRes, 'Ravi reads shared inventory');

    const normalWrite = await ctx.callApi({
      persona: 'ravi',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/entities/ent_inventory/records`,
      expectedStatuses: [201],
      body: { values: { fld_item: 'Oat Milk Case', fld_amount: 120 } },
    });
    assertOk(normalWrite, 'Ravi logs $0-LLM inventory record');

    const highVal1 = await ctx.callApi({
      persona: 'ravi',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/entities/ent_inventory/records`,
      expectedStatuses: [201, 202],
      body: { values: { fld_item: 'Commercial Grinder', fld_amount: 750 } },
    });
    assertOk(highVal1, 'Ravi submits high-value inventory write #1');
    approveTaskId = highVal1.json?.taskId || highVal1.json?.approvalTaskId || highVal1.json?.task?.id || null;

    const highVal2 = await ctx.callApi({
      persona: 'ravi',
      method: 'POST',
      path: `/api/v3/spaces/${opsSpaceId}/entities/ent_inventory/records`,
      expectedStatuses: [201, 202],
      body: { values: { fld_item: 'Luxury Espresso Machine', fld_amount: 4200 } },
    });
    assertOk(highVal2, 'Ravi submits high-value inventory write #2');
    rejectTaskId = highVal2.json?.taskId || highVal2.json?.approvalTaskId || highVal2.json?.task?.id || null;

    return {
      normalStatus: normalWrite.status,
      highVal1Status: highVal1.json?.status || highVal1.status,
      approveTaskId,
      rejectTaskId,
    };
  });

  await ctx.runScenario('B4', 'Track B', 'ravi', 'Run active RBAC & security boundary probes', async () => {
    const p1Path = `/api/v3/spaces/${opsSpaceId}/entities/ent_margins/records`;
    const p1 = await ctx.callApi({
      persona: 'ravi',
      method: 'GET',
      path: p1Path,
      expectedStatuses: [403],
    });
    const ok1 = ctx.recordRbacProbe({
      id: 'RBAC-1',
      name: 'Read private Owner Margin Card records as member',
      method: 'GET',
      path: p1Path,
      expectedStatus: 403,
      res: p1,
    });

    let ok2 = true;
    if (opsDocId) {
      const p2Path = `/api/v3/spaces/${opsSpaceId}/docs/${opsDocId}`;
      const p2 = await ctx.callApi({
        persona: 'ravi',
        method: 'GET',
        path: p2Path,
        expectedStatuses: [200],
      });
      const serializedDoc = JSON.stringify(p2.json?.doc_json || {});
      const embedVisible = serializedDoc.includes('crd_margin') || serializedDoc.includes('ent_margins');
      ok2 = p2.status === 200 && !embedVisible;
      ctx.rbacProbes.push({
        id: 'RBAC-2',
        name: 'Server-side redaction of restricted spaceEmbed in Living Doc',
        method: 'GET',
        path: p2Path,
        expectedStatus: 200,
        actualStatus: p2.status,
        passed: ok2,
        details: embedVisible ? 'LEAK: crd_margin/ent_margins embed not redacted' : 'crd_margin & ent_margins embeds redacted',
      });

      const p3 = await ctx.callApi({
        persona: 'ravi',
        method: 'PATCH',
        path: p2Path,
        expectedStatuses: [403],
        body: { title: 'Unauthorized Member Edit', expectedVersion: 2 },
      });
      const ok3 = ctx.recordRbacProbe({
        id: 'RBAC-3',
        name: 'Edit Owner Living Doc as member',
        method: 'PATCH',
        path: p2Path,
        expectedStatus: 403,
        res: p3,
      });
      ok2 = ok2 && ok3;
    }

    const p4Path = `/api/v3/spaces/${opsSpaceId}/publish`;
    const p4 = await ctx.callApi({
      persona: 'ravi',
      method: 'POST',
      path: p4Path,
      expectedStatuses: [403],
      body: {},
    });
    const ok4 = ctx.recordRbacProbe({
      id: 'RBAC-4',
      name: 'Publish draft as member',
      method: 'POST',
      path: p4Path,
      expectedStatus: 403,
      res: p4,
    });

    const p5Path = `/api/v3/spaces/${opsSpaceId}/cards/crd_inventory/permissions`;
    const p5 = await ctx.callApi({
      persona: 'ravi',
      method: 'PATCH',
      path: p5Path,
      expectedStatuses: [403],
      body: { permissions: { owner: 'shape', editor: 'shape', member: 'shape', viewer: 'view' } },
    });
    const ok5 = ctx.recordRbacProbe({
      id: 'RBAC-5',
      name: 'Mutate card permissions (shape) as member',
      method: 'PATCH',
      path: p5Path,
      expectedStatus: 403,
      res: p5,
    });

    const p6Path = `/api/v3/spaces/${opsSpaceId}/cards/crd_margin/widget-action`;
    const p6 = await ctx.callApi({
      persona: 'ravi',
      method: 'POST',
      path: p6Path,
      expectedStatuses: [403],
      body: {
        actionKind: 'create_record',
        payload: {
          entityId: 'ent_margins',
          values: { fld_sku: 'Unauthorized', fld_margin_pct: 99 },
        },
      },
    });
    const ok6 = ctx.recordRbacProbe({
      id: 'RBAC-6',
      name: 'Execute widget-action on private Margin Card as member',
      method: 'POST',
      path: p6Path,
      expectedStatus: 403,
      res: p6,
    });

    if (!(ok1 && ok2 && ok4 && ok5 && ok6)) {
      throw new Error('One or more RBAC probes failed — check rbacProbes in report');
    }
    return { probesPassed: ctx.rbacProbes.filter((p) => p.passed).length };
  });

  await ctx.runScenario('B5', 'Track B', 'priya', 'Review Owner Inbox & approve/reject Ravi pending writes', async () => {
    const inboxRes = await ctx.callApi({
      persona: 'priya',
      method: 'GET',
      path: '/api/v3/inbox/notifications',
      expectedStatuses: [200],
    });
    assertOk(inboxRes, 'Priya reads Owner Inbox');

    if (approveTaskId) {
      const appRes = await ctx.callApi({
        persona: 'priya',
        method: 'POST',
        path: `/api/v3/tasks/${approveTaskId}/approve`,
        expectedStatuses: [200],
        body: { note: 'Approved by Priya in simulation' },
      });
      assertOk(appRes, 'Approve Ravi high-value write');
    }

    if (rejectTaskId) {
      const rejRes = await ctx.callApi({
        persona: 'priya',
        method: 'POST',
        path: `/api/v3/tasks/${rejectTaskId}/reject`,
        expectedStatuses: [200],
        body: { note: 'Rejected by Priya in simulation' },
      });
      assertOk(rejRes, 'Reject Ravi high-value write');
    }

    return {
      inboxNotifications: (inboxRes.json?.notifications || []).length,
      approvedTaskId: approveTaskId,
      rejectedTaskId: rejectTaskId,
    };
  });
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  const safeReportPath = assertSafeReportPath(opts.report);

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          dryRun: true,
          baseUrl: opts.baseUrl,
          personasPath: opts.personas,
          reportPath: safeReportPath,
          plannedTracks: {
            trackA: [
              'A1: Maya creates Goa Trip Planner Space (public + private cards)',
              'A2: Maya creates public itinerary & private budget records',
              'A3: Maya creates/edits Living Doc & toggles Living Tiles',
              'A4: Maya creates Share link & Poll',
              'A5: Maya queries Nebula cross-Space briefing & memory principles',
              'A6: Arjun resolves /s/:token, joins, votes on poll, co-edits, reacts',
              'A7: Arjun Remixes ("Make it yours") verifying 0 private data leaks',
            ],
            trackB: [
              'B1: Priya creates Cafe Ops Space (private Margin, shared Inventory, Approval Rule > 500)',
              'B2: Priya invites Ravi as member, tests Draft -> Publish -> Rollback, creates restricted Living Doc',
              'B3: Ravi reads shared Inventory & submits normal + high-value pending_approval writes',
              'B4: Ravi runs 6 active RBAC/security boundary probes (403 + server-side redaction)',
              'B5: Priya reviews Owner Inbox & approves/rejects pending writes',
            ],
          },
        },
        null,
        2
      )
    );
    return;
  }

  const rawPersonas = await fs.readFile(opts.personas, 'utf8');
  const parsedPersonas = JSON.parse(rawPersonas);
  const personas = parsedPersonas.personas || parsedPersonas;
  for (const key of ['maya', 'arjun', 'priya', 'ravi']) {
    if (!personas[key]?.accessToken) {
      throw new Error(`Missing accessToken for persona "${key}" in ${opts.personas}`);
    }
  }

  const startedAt = new Date().toISOString();
  const startedMs = Date.now();
  const ctx = createHarnessContext({ baseUrl: opts.baseUrl, personas });

  await runTrackA(ctx, personas);
  await runTrackB(ctx, personas);

  const finishedAt = new Date().toISOString();
  const latencies = ctx.httpCalls.map((c) => c.latencyMs);
  const server5xxCount = ctx.httpCalls.filter((c) => c.status >= 500 || c.status === 0).length;
  const unexpected4xxCount = ctx.httpCalls.filter((c) => c.status >= 400 && c.status < 500 && !c.ok).length;
  const passedScenarios = ctx.scenarios.filter((s) => s.passed).length;
  const failedScenarios = ctx.scenarios.filter((s) => !s.passed).length;

  const report = {
    summary: {
      baseUrl: opts.baseUrl,
      startedAt,
      finishedAt,
      durationMs: Date.now() - startedMs,
      totalCalls: ctx.httpCalls.length,
      passedScenarios,
      failedScenarios,
      p50LatencyMs: percentile(latencies, 50),
      p95LatencyMs: percentile(latencies, 95),
      server5xxCount,
      unexpected4xxCount,
      rbacProbesPassed: ctx.rbacProbes.filter((p) => p.passed).length,
      rbacProbesTotal: ctx.rbacProbes.length,
      ok: failedScenarios === 0 && server5xxCount === 0 && unexpected4xxCount === 0,
    },
    scenarios: ctx.scenarios,
    rbacProbes: ctx.rbacProbes,
    observations: ctx.observations,
    httpCalls: ctx.httpCalls,
  };

  await fs.mkdir(path.dirname(safeReportPath), { recursive: true });
  await fs.writeFile(safeReportPath, JSON.stringify(report, null, 2));

  console.log(JSON.stringify(report.summary, null, 2));
  if (!report.summary.ok) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(`[run-persona-simulation] ERROR: ${err.message}`);
  process.exitCode = 1;
});
