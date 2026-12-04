import { expect, installMockBackend, test, type MockSpaceState } from './fixtures';

function makeLivingDocSpace(): MockSpaceState {
  return {
    space: {
      id: 'space_living_doc',
      name: 'Trip Planning',
      icon: 'map',
      themeKey: 'warm-mango',
      role: 'owner',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    document: {
      version: 3,
      id: 'space_living_doc',
      name: 'Trip Planning',
      entities: {
        expenses: {
          id: 'expenses',
          label: 'Expenses',
          singularLabel: 'Expense',
          fields: {
            item: { id: 'item', label: 'Item', type: 'text', required: true },
            amount: { id: 'amount', label: 'Amount', type: 'number' },
          },
        },
      },
      cards: [
        {
          id: 'card_split',
          title: 'Notes & Budget',
          icon: 'file-text',
          openByDefault: true,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              label: 'Main',
              kind: 'blocks',
              blocks: [
                {
                  id: 'blk_cols',
                  type: 'columns',
                  props: { columns: 2, gap: 'md' },
                  children: [
                    {
                      id: 'blk_doc_in_col',
                      type: 'living-doc',
                      props: { docId: 'doc_trip', title: 'Trip Notes' },
                    },
                    {
                      id: 'blk_table_in_col',
                      type: 'table',
                      props: { entityId: 'expenses', title: 'Budget Table', fieldIds: ['item', 'amount'] },
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
      docs: {
        doc_trip: {
          id: 'doc_trip',
          title: 'Trip Notes',
          initialMarkdown: 'Flight and hotel notes',
        },
      },
      queries: {},
      aiTasks: {},
    },
    desk: {
      openCardIds: ['card_split'],
      minimizedCardIds: [],
      focusedCardId: 'card_split',
      activeViewMap: {},
    },
    recordsByEntity: {
      expenses: [
        {
          id: 'rec_exp_1',
          entityId: 'expenses',
          values: { item: 'Train Pass', amount: 120 },
          version: 1,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      ],
    },
    docsById: {
      doc_trip: {
        id: 'doc_trip',
        spaceId: 'space_living_doc',
        title: 'Trip Notes',
        docJson: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Flight and hotel notes' }],
            },
          ],
        },
        markdownCache: 'Flight and hotel notes',
        recordVersion: 1,
        updatedAt: '2026-11-27T00:00:00.000Z',
      },
    },
    polls: [],
    members: [
      {
        userId: 'user_owner',
        name: 'Owner',
        email: 'owner@spacemango.local',
        avatarInitials: 'OW',
        role: 'owner',
      },
    ],
    shareLinks: [],
    cardPermissions: {},
  };
}

test('living-doc-blocks: slash insert of live table & poll inside Living Doc + Columns([LivingDoc, Table]) rendering', async ({
  page,
  context,
  v4Guard,
}) => {
  const space = makeLivingDocSpace();
  await installMockBackend(context, { spaces: [space] });

  await page.goto('/?login=1');

  // Verify Columns([LivingDoc, Table]) renders both columns cleanly
  await expect(page.getByRole('heading', { name: 'Notes & Budget' })).toBeVisible();
  await expect(page.getByText('Flight and hotel notes')).toBeVisible();
  await expect(page.getByText('Train Pass').locator('visible=true').first()).toBeVisible();

  // Focus the Tiptap ProseMirror editor inside Living Doc and trigger "/" slash menu for Team Poll
  const editor = page.locator('.ProseMirror').first();
  await editor.click();
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');

  const pollSlashItem = page.getByRole('menuitem', { name: /Team Poll/i }).first();
  await expect(pollSlashItem).toBeVisible();
  await pollSlashItem.click();

  // Verify embedded Poll block renders inside the Living Doc
  await expect(page.getByRole('region', { name: 'What should we do next?' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Option A/i })).toBeVisible();

  // Trigger "/" slash menu at the end of the editor and insert Live Table
  await page.evaluate(() => {
    const pm = document.querySelector('.ProseMirror') as HTMLElement | null;
    if (pm) pm.focus();
  });
  await page.keyboard.press('Enter');
  await page.keyboard.type('/');

  const tableSlashItem = page.getByRole('menuitem', { name: /Live Table/i }).first();
  await expect(tableSlashItem).toBeVisible();
  await tableSlashItem.click();

  // Verify embedded Live Table renders inside the Living Doc (now 2 visible tables showing Train Pass)
  await expect(page.getByText('Train Pass').locator('visible=true')).toHaveCount(2);

  v4Guard.assertClean();
});

test('Cards reflow when Chat reduces the available Desk width', async ({ page, context, v4Guard }, testInfo) => {
  const space = makeLivingDocSpace();
  const [notes] = space.document.cards as Array<Record<string, unknown>>;
  space.document.cards = [
    notes,
    {
      ...notes,
      id: 'card_schedule',
      title: 'The Full Trip Schedule',
      defaultViewId: 'view_schedule',
      views: [{ id: 'view_schedule', label: 'Schedule', kind: 'overview', blocks: [] }],
    },
  ];
  space.desk.openCardIds.push('card_schedule');
  space.desk.focusedCardId = null;
  await installMockBackend(context, { spaces: [space] });
  await page.setViewportSize({ width: 1024, height: 936 });
  await page.goto('/?login=1');

  const grid = page.locator('.v3-cards-grid');
  const columns = () => grid.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  const chat = page.getByRole('complementary', { name: 'Nebula Chat' });
  const spaceRail = page.getByRole('navigation', { name: 'Spaces' });

  // 3-pane desktop Sidebar mode auto-opens Chat and focuses the active Card cleanly
  await expect(chat).toBeVisible();
  await expect(spaceRail).toBeVisible();
  await expect.poll(columns).toBe(1);

  const notesCard = page.locator('[data-card-id="card_split"]');
  const insert = notesCard.getByRole('button', { name: 'Insert', exact: true });
  await expect(insert).toBeVisible();
  await expect(notesCard.getByRole('button', { name: 'CSV', exact: true })).toBeVisible();

  const cardControlsFit = () => page.evaluate(() => {
    const chatEl = document.querySelector('.v3-chat-panel');
    const chatRect = chatEl?.getBoundingClientRect();
    const isCenterChat = Boolean(chatEl?.classList.contains('v3-chat-panel--center'));
    const controls = document.querySelectorAll([
      '.v3-card-title', '.v3-card-window-actions button', '.v3-doc-title-text',
      '.v3-doc-status-right button', '.v3-table-controls input', '.v3-table-controls button',
    ].join(', '));
    return [...controls].filter((control) => control.getClientRects().length).every((control) => {
      const container = control.closest('.v3-card-header, .v3-doc-status-bar, .v3-table-toolbar')!;
      const bounds = container.getBoundingClientRect();
      const { left, right } = control.getBoundingClientRect();
      const chatClear = !chatRect
        ? true
        : isCenterChat
          ? left >= chatRect.right - 1
          : right <= chatRect.left + 1;
      return left >= bounds.left && right <= bounds.right && chatClear;
    });
  });

  const threePaneOrdered = () => page.evaluate(() => {
    const rail = document.querySelector('.v3-space-rail')?.getBoundingClientRect();
    const centerChat = document.querySelector('.v3-chat-panel--center')?.getBoundingClientRect();
    const main = document.querySelector('.v3-desk-main')?.getBoundingClientRect();
    if (!rail || !centerChat || !main) return false;
    return rail.right <= centerChat.left + 1 && centerChat.right <= main.left + 1;
  });

  await expect.poll(threePaneOrdered).toBe(true);
  await expect.poll(cardControlsFit).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('cards-with-chat.png'), animations: 'disabled' });

  // Collapsing Chat in 3-pane mode restores the 2-card grid cleanly
  await page.getByRole('button', { name: 'Hide Chat panel' }).click();
  await expect(chat).toBeHidden();
  await expect.poll(columns).toBe(2);
  await expect.poll(cardControlsFit).toBe(true);
  await expect.poll(() => page.locator('[data-card-id="card_schedule"]').evaluate((card) => {
    const header = card.querySelector('.v3-card-header')!;
    const nav = card.querySelector('.v3-card-bottom-nav')!;
    return nav.getBoundingClientRect().top >= header.getBoundingClientRect().bottom;
  })).toBe(true);

  // Re-opening via the Chat button restores 3-pane focused layout at 1024px and 1280px
  await page.getByRole('button', { name: 'Chat', exact: true }).click();
  await expect(chat).toBeVisible();
  await expect.poll(columns).toBe(1);
  await expect.poll(threePaneOrdered).toBe(true);
  await expect.poll(cardControlsFit).toBe(true);

  await page.setViewportSize({ width: 1280, height: 936 });
  await expect.poll(threePaneOrdered).toBe(true);
  await expect.poll(cardControlsFit).toBe(true);

  await page.getByRole('button', { name: 'Hide Chat panel' }).click();
  await expect.poll(columns).toBe(2);
  await expect.poll(cardControlsFit).toBe(true);

  await page.setViewportSize({ width: 320, height: 844 });
  await expect.poll(columns).toBe(1);
  await expect.poll(cardControlsFit).toBe(true);
  await insert.click();
  const insertMenu = notesCard.getByRole('menu', { name: 'Insert formatting or live element' });
  await expect(insertMenu).toBeVisible();
  const menuBounds = (await insertMenu.boundingBox())!;
  expect(menuBounds.x).toBeGreaterThanOrEqual(0);
  expect(menuBounds.x + menuBounds.width).toBeLessThanOrEqual(320);
  await insert.click();

  await page.setViewportSize({ width: 390, height: 844 });
  const scheduleTab = page.getByRole('tablist', { name: 'Open Cards' })
    .getByRole('tab', { name: 'The Full Trip Schedule', exact: true });
  const scheduleHeading = page.getByRole('heading', { name: 'The Full Trip Schedule' });
  await expect(scheduleHeading).toBeHidden();
  await scheduleTab.click();
  await expect(scheduleHeading).toBeVisible();
  await expect(notesCard).toBeHidden();
  v4Guard.assertClean();
});
