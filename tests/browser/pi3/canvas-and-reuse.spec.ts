import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import {
  test,
  expect,
  type APIRequestContext,
  type Page,
} from '../../../apps/fluid-workspace/node_modules/playwright/test.mjs';

const BANNED_JARGON_TERMS = [
  'schema',
  'JSON',
  'entity',
  'CRUD',
  'Postgres',
  'RLS',
  'ontology',
] as const;

interface PageGuardReport {
  consoleErrors: string[];
  pageErrors: string[];
  httpErrors: Array<{ url: string; status: number }>;
  assertClean: () => void;
}

function attachStrictPageGuards(page: Page): PageGuardReport {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const httpErrors: Array<{ url: string; status: number }> = [];

  page.on('console', (msg) => {
    if (msg.type() !== 'error') return;
    consoleErrors.push(msg.text());
  });

  page.on('pageerror', (err) => {
    pageErrors.push(err.message || String(err));
  });

  page.on('response', (res) => {
    const status = res.status();
    if (status >= 400) {
      httpErrors.push({ url: res.url(), status });
    }
  });

  return {
    consoleErrors,
    pageErrors,
    httpErrors,
    assertClean() {
      expect(pageErrors, `Uncaught pageerror(s): ${pageErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Console error(s): ${consoleErrors.join(' | ')}`).toEqual([]);
      expect(
        httpErrors,
        `Unexpected HTTP >= 400 response(s): ${JSON.stringify(httpErrors)}`,
      ).toEqual([]);
    },
  };
}

async function assertNoBannedJargon(page: Page): Promise<void> {
  const visibleText = await page.evaluate(() => document.body?.innerText || '');
  const hits: string[] = [];
  for (const term of BANNED_JARGON_TERMS) {
    const re = new RegExp(`\\b${term}\\b`, 'i');
    if (re.test(visibleText)) {
      hits.push(term);
    }
  }
  expect(hits, `Found banned jargon in DOM: ${hits.join(', ')}`).toEqual([]);
}

async function apiJson<T = Record<string, unknown>>(
  request: APIRequestContext,
  baseUrl: string,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  urlPath: string,
  options: {
    actor: string;
    body?: unknown;
  },
): Promise<{ status: number; data: T | null }> {
  const targetUrl = `${baseUrl}${urlPath}`;
  const res = await request.fetch(targetUrl, {
    method,
    headers: {
      'content-type': 'application/json',
      'x-space-mango-actor': options.actor,
    },
    data: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  const text = await res.text();
  let data: T | null = null;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      data = null;
    }
  }
  return { status: res.status(), data };
}

async function findFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 3148;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // Wait for server startup
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for ${baseUrl}/api/health`);
}

function makeSpaceDocument(name: string, cardId: string, cardTitle: string, entityLabel: string) {
  return {
    version: 4,
    name,
    entities: {
      items: {
        id: 'items',
        label: entityLabel,
        singularLabel: 'Item',
        fields: {
          title: { id: 'title', label: 'Title', type: 'text', required: true },
        },
      },
    },
    cards: [
      {
        id: cardId,
        title: cardTitle,
        icon: 'check-square',
        openByDefault: true,
        permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
        views: [
          {
            id: 'view_main',
            title: 'Main',
            kind: 'overview',
            blocks: [
              {
                id: `blk_${cardId}_table`,
                type: 'table',
                props: { entityId: 'items', title: entityLabel, fieldIds: ['title'] },
              },
            ],
          },
        ],
      },
    ],
    docs: {},
    queries: {},
    aiTasks: {},
  };
}

let serverProcess: ChildProcess | null = null;
let resolvedBaseUrl = process.env.PLAYWRIGHT_BASE_URL || '';

test.use({
  viewport: { width: 1440, height: 900 },
  serviceWorkers: 'block',
});

test.describe.configure({ mode: 'serial' });

test.describe('PI-3 Real server.js E2E — Duplicate Space Reuse, 3-Pane Sidebar & Infinite Canvas', () => {
  test.beforeAll(async () => {
    if (resolvedBaseUrl) return;
    const port = await findFreePort();
    resolvedBaseUrl = `http://127.0.0.1:${port}`;
    const repoRoot = path.resolve(process.cwd());
    serverProcess = spawn('node', ['apps/fluid-workspace/server.js'], {
      cwd: repoRoot,
      env: {
        ...process.env,
        HOST: '127.0.0.1',
        PORT: String(port),
        SPACE_MANGO_V3_SEED_SAMPLES: '0',
        FLUID_DISABLE_FIREBASE_AUTH: '1',
        OPENROUTER_API_KEY: '',
        FLUID_OPENROUTER_API_KEY: '',
        GEMINI_API_KEY: '',
        OPENAI_API_KEY: '',
        NEBULA_DISABLE_GEMINI: '1',
      },
      stdio: 'pipe',
    });
    await waitForHealth(resolvedBaseUrl);
  });

  test.afterAll(async () => {
    if (serverProcess) {
      serverProcess.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 300));
      serverProcess = null;
    }
  });

  test('Flow A: Duplicate Space Prevention & 3-Choice Reuse + Explicit Separate Space Override', async ({
    page,
    request,
  }) => {
    const actor = `usr_pi3_flow_a_${Date.now()}`;
    const guard = attachStrictPageGuards(page);

    const homeReno = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Home renovation', 'crd_reno', 'Renovation Checklist', 'Tasks'),
      },
    );
    expect(homeReno.status).toBe(201);
    const homeRenoId = homeReno.data!.space.id;

    const errands = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Weekly Errands', 'crd_errands', 'Errands List', 'Errands'),
      },
    );
    expect(errands.status).toBe(201);
    const errandsId = errands.data!.space.id;

    await page.setExtraHTTPHeaders({ 'x-space-mango-actor': actor });
    await page.goto(`${resolvedBaseUrl}/?login=1&space=${encodeURIComponent(errandsId)}`);

    await expect(page.getByRole('heading', { name: 'Errands List' })).toBeVisible();

    const chatInput = page.locator('#v3-chat-textarea');
    await expect(chatInput).toBeVisible();
    await chatInput.fill('build home renovation');
    await chatInput.press('Enter');

    // Assert 3-choice reuse question_card appears and 0 duplicate Spaces are created
    const openExistingBtn = page.getByRole('button', { name: /Open existing Space/i });
    const optimizeBtn = page.getByRole('button', { name: /Optimize & update existing/i });
    const createNewBtn = page.getByRole('button', { name: /Create new Space anyway/i });

    await expect(openExistingBtn).toBeVisible({ timeout: 10_000 });
    await expect(optimizeBtn).toBeVisible();
    await expect(createNewBtn).toBeVisible();

    const spacesAfterReusePrompt = await apiJson<{ spaces: Array<{ id: string; name: string }> }>(
      request,
      resolvedBaseUrl,
      'GET',
      '/api/v3/spaces',
      { actor },
    );
    expect(spacesAfterReusePrompt.status).toBe(200);
    expect(spacesAfterReusePrompt.data?.spaces.length).toBe(2);

    // Click "Open existing Space" and verify workspace switches to "Home renovation"
    await openExistingBtn.click();
    await expect(page.getByRole('heading', { name: 'Renovation Checklist' })).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole('navigation', { name: 'Spaces' }).getByRole('button', { name: 'Home renovation' }),
    ).toHaveAttribute('aria-current', 'page');

    const spacesAfterOpenExisting = await apiJson<{ spaces: Array<{ id: string; name: string }> }>(
      request,
      resolvedBaseUrl,
      'GET',
      '/api/v3/spaces',
      { actor },
    );
    expect(spacesAfterOpenExisting.data?.spaces.length).toBe(2);

    // Explicitly ask for a separate Space and verify a 3rd Space is created
    await chatInput.fill('create a separate home renovation space');
    await chatInput.press('Enter');

    await expect
      .poll(
        async () => {
          const list = await apiJson<{ spaces: Array<{ id: string; name: string }> }>(
            request,
            resolvedBaseUrl,
            'GET',
            '/api/v3/spaces',
            { actor },
          );
          return list.data?.spaces.length ?? 0;
        },
        { timeout: 15_000 },
      )
      .toBe(3);

    const spacesAfterSeparate = await apiJson<{ spaces: Array<{ id: string; name: string }> }>(
      request,
      resolvedBaseUrl,
      'GET',
      '/api/v3/spaces',
      { actor },
    );
    expect(spacesAfterSeparate.data?.spaces.some((s) => s.id === homeRenoId)).toBe(true);

    await assertNoBannedJargon(page);
    guard.assertClean();
  });

  test('Flow B: 3-Pane Sidebar Mode + Space-Scoped Chat & Coordinated Space Switching', async ({
    page,
    request,
  }) => {
    const actor = `usr_pi3_flow_b_${Date.now()}`;
    const guard = attachStrictPageGuards(page);

    const spaceA = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Morning Journal', 'crd_journal', 'Journal Entries', 'Entries'),
      },
    );
    expect(spaceA.status).toBe(201);
    const spaceAId = spaceA.data!.space.id;

    const spaceB = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Fitness Log', 'crd_fitness', 'Workout Plan', 'Workouts'),
      },
    );
    expect(spaceB.status).toBe(201);

    await page.setExtraHTTPHeaders({ 'x-space-mango-actor': actor });
    await page.goto(`${resolvedBaseUrl}/?login=1&space=${encodeURIComponent(spaceAId)}`);

    const spaceRail = page.getByRole('navigation', { name: 'Spaces' });
    const newSpaceBtn = spaceRail.getByRole('button', { name: 'New Space' });
    const spaceABtn = spaceRail.getByRole('button', { name: 'Morning Journal' });
    const spaceBBtn = spaceRail.getByRole('button', { name: 'Fitness Log' });
    const chatPanel = page.getByRole('complementary', { name: 'Nebula Chat' });
    const deskMain = page.locator('main.v3-desk-main');
    const journalCard = page.locator('[data-card-id="crd_journal"]');

    await expect(spaceRail).toBeVisible();
    await expect(newSpaceBtn).toBeVisible();
    await expect(spaceABtn).toHaveAttribute('aria-current', 'page');
    await expect(spaceBBtn).toBeVisible();
    await expect(chatPanel).toBeVisible();
    await expect(chatPanel.locator('.v3-chat-title')).toHaveText('Morning Journal');
    await expect(journalCard).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Journal Entries' })).toBeVisible();

    // Verify 3 panes are ordered left-to-right at 1440x900 with zero overlap
    const railBox = (await spaceRail.boundingBox())!;
    const chatBox = (await chatPanel.boundingBox())!;
    const mainBox = (await deskMain.boundingBox())!;
    const cardBox = (await journalCard.boundingBox())!;

    expect(railBox.x).toBeGreaterThanOrEqual(0);
    expect(railBox.x + railBox.width).toBeLessThanOrEqual(chatBox.x + 1);
    expect(chatBox.x + chatBox.width).toBeLessThanOrEqual(mainBox.x + 1);
    expect(cardBox.x).toBeGreaterThanOrEqual(chatBox.x + chatBox.width - 1);
    expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(1440);

    // Send a Space-scoped message in Morning Journal and wait for the turn to settle
    const chatInput = page.locator('#v3-chat-textarea');
    await chatInput.fill('Remember my morning goal is 20 minutes of writing');
    await chatInput.press('Enter');
    await expect(
      chatPanel.getByText('Remember my morning goal is 20 minutes of writing'),
    ).toBeVisible();
    await expect(chatPanel.getByRole('button', { name: 'Stop generating' })).toBeHidden({
      timeout: 10_000,
    });
    await expect(chatInput).toBeEnabled();

    // Switch to Fitness Log via Left SpaceRail -> both Chat thread and Right Card pane switch together
    await spaceBBtn.click();
    await expect(spaceBBtn).toHaveAttribute('aria-current', 'page');
    await expect(chatPanel.locator('.v3-chat-title')).toHaveText('Fitness Log');
    await expect(page.getByRole('heading', { name: 'Workout Plan' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Journal Entries' })).toBeHidden();
    await expect(
      chatPanel.getByText('Remember my morning goal is 20 minutes of writing'),
    ).toBeHidden();

    // Switch back to Morning Journal -> SpaceRail, Chat title, Card pane, and thread fetch switch together
    const threadMessagesReq = page.waitForRequest(
      (req) => /\/api\/v3\/nebula\/threads\/[^/]+\/messages$/.test(new URL(req.url()).pathname),
      { timeout: 10_000 },
    );
    await spaceABtn.click();
    await expect(spaceABtn).toHaveAttribute('aria-current', 'page');
    await expect(chatPanel.locator('.v3-chat-title')).toHaveText('Morning Journal');
    await expect(page.getByRole('heading', { name: 'Journal Entries' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Workout Plan' })).toBeHidden();
    const req = await threadMessagesReq;
    expect(req.url()).toContain('/api/v3/nebula/threads/');

    await assertNoBannedJargon(page);
    guard.assertClean();
  });

  test('Flow C: Multi-Space Infinite Canvas + Add-to-Left + Smooth Pan + Nebula Navigation', async ({
    page,
    request,
  }) => {
    const actor = `usr_pi3_flow_c_${Date.now()}`;
    const guard = attachStrictPageGuards(page);

    const sp1 = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Studio Notes', 'crd_studio', 'Studio Board', 'Notes'),
      },
    );
    expect(sp1.status).toBe(201);
    const space1Id = sp1.data!.space.id;

    const sp2 = await apiJson<{ space: { id: string } }>(
      request,
      resolvedBaseUrl,
      'POST',
      '/api/v3/spaces',
      {
        actor,
        body: makeSpaceDocument('Budget Tracker', 'crd_budget', 'Monthly Budget', 'Expenses'),
      },
    );
    expect(sp2.status).toBe(201);
    const space2Id = sp2.data!.space.id;

    await page.setExtraHTTPHeaders({ 'x-space-mango-actor': actor });
    await page.goto(`${resolvedBaseUrl}/?login=1&space=${encodeURIComponent(space1Id)}`);

    // Switch to Infinite Canvas mode via SpaceRail toggle
    await page.getByRole('button', { name: 'Infinite Canvas' }).click();
    const canvasBoard = page.getByRole('region', { name: 'Infinite Canvas Board' });
    await expect(canvasBoard).toBeVisible();

    const cluster1 = page.locator(`[data-canvas-space-id="${space1Id}"]`);
    const cluster1Header = cluster1.locator('.v3-canvas-space-cluster');
    await expect(cluster1Header).toBeVisible();
    await expect(cluster1.getByRole('heading', { name: 'Studio Board' })).toBeVisible();

    // Add second Space onto the Infinite Canvas
    await page.getByRole('button', { name: 'Add Budget Tracker Space to canvas' }).click();

    const cluster2 = page.locator(`[data-canvas-space-id="${space2Id}"]`);
    const cluster2Header = cluster2.locator('.v3-canvas-space-cluster');
    await expect(cluster2Header).toBeVisible({ timeout: 10_000 });

    // Both Spaces remain live and mounted simultaneously
    await expect(cluster1.getByRole('heading', { name: 'Studio Board' })).toBeVisible();
    await expect(cluster2.getByRole('heading', { name: 'Monthly Budget' })).toBeVisible();

    // Verify new Space (cluster2) is placed to the LEFT of Space 1 (cluster1) and smooth-panned into view
    await expect
      .poll(
        async () => {
          const b1 = await cluster1Header.boundingBox();
          const b2 = await cluster2Header.boundingBox();
          return b1 && b2 ? { x1: b1.x, x2: b2.x } : null;
        },
        { timeout: 5_000 },
      )
      .toMatchObject({
        x2: expect.any(Number),
      });
    await expect
      .poll(async () => (await cluster2Header.boundingBox())!.x, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(0);
    const box1 = (await cluster1Header.boundingBox())!;
    const box2 = (await cluster2Header.boundingBox())!;
    expect(box2.x).toBeLessThan(box1.x);
    expect(box2.x).toBeLessThan(1440);

    // Open Nebula Chat in Canvas mode (if collapsed) and ask Nebula to pan to Space 1 and zoom out
    const chatInput = page.locator('#v3-chat-textarea');
    if (!(await chatInput.isVisible())) {
      await page.getByRole('button', { name: 'Chat', exact: true }).click();
    }
    await expect(chatInput).toBeVisible();

    const stage = page.locator('.v3-infinite-canvas-stage');
    const transformBeforePan = await stage.evaluate((el) => (el as HTMLElement).style.transform);

    await chatInput.fill('pan to Studio Notes space');
    await chatInput.press('Enter');

    await expect
      .poll(async () => await stage.evaluate((el) => (el as HTMLElement).style.transform), {
        timeout: 10_000,
      })
      .not.toBe(transformBeforePan);

    // Wait for smooth pan animation (280ms) and Nebula turn to settle, then verify Space 1 is panned into view
    await expect
      .poll(async () => (await cluster1Header.boundingBox())!.x, { timeout: 5_000 })
      .toBeGreaterThanOrEqual(0);
    const box1AfterPan = (await cluster1Header.boundingBox())!;
    expect(box1AfterPan.x).toBeLessThan(1440);
    await expect(chatInput).toBeEnabled({ timeout: 10_000 });

    const zoomBtn = page.getByRole('button', { name: 'Reset canvas zoom and pan' });
    const zoomTextBefore = await zoomBtn.innerText();
    const transformBeforeZoom = await stage.evaluate((el) => (el as HTMLElement).style.transform);

    await chatInput.fill('zoom out');
    await chatInput.press('Enter');

    await expect
      .poll(async () => await stage.evaluate((el) => (el as HTMLElement).style.transform), {
        timeout: 10_000,
      })
      .not.toBe(transformBeforeZoom);

    const zoomTextAfter = await zoomBtn.innerText();
    expect(parseInt(zoomTextAfter, 10)).toBeLessThan(parseInt(zoomTextBefore, 10));

    await assertNoBannedJargon(page);
    guard.assertClean();
  });
});
