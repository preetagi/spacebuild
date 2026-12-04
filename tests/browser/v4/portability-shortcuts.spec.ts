import { expect, installMockBackend, test, type MockSpaceState } from './fixtures';

function makeSpaceA(): MockSpaceState {
  return {
    space: {
      id: 'space_alpha',
      name: 'Alpha Space',
      icon: 'home',
      themeKey: 'warm-mango',
      role: 'owner',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    document: {
      version: 3,
      id: 'space_alpha',
      name: 'Alpha Space',
      entities: {
        tasks: {
          id: 'tasks',
          label: 'Tasks',
          singularLabel: 'Task',
          fields: { title: { id: 'title', label: 'Title', type: 'text', required: true } },
        },
      },
      cards: [
        {
          id: 'card_alpha_1',
          title: 'Alpha Tracker',
          icon: 'check-square',
          openByDefault: true,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              title: 'Main',
              kind: 'blocks',
              blocks: [{ id: 'blk_a1', type: 'table', props: { entityId: 'tasks', title: 'Tasks', fieldIds: ['title'] } }],
            },
          ],
        },
        {
          id: 'card_alpha_2',
          title: 'Alpha Notes',
          kind: 'doc',
          docId: 'doc_alpha',
          icon: 'file-text',
          openByDefault: true,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              title: 'Main',
              kind: 'doc',
              docId: 'doc_alpha',
              blocks: [],
            },
          ],
        },
      ],
      docs: {
        doc_alpha: { id: 'doc_alpha', title: 'Alpha Notes', initialMarkdown: 'Alpha note body' },
      },
      queries: {},
      aiTasks: {},
    },
    desk: {
      openCardIds: ['card_alpha_1', 'card_alpha_2'],
      minimizedCardIds: [],
      focusedCardId: 'card_alpha_1',
      activeViewMap: {},
    },
    recordsByEntity: {
      tasks: [
        {
          id: 'rec_a1',
          entityId: 'tasks',
          values: { title: 'Alpha Task 1' },
          version: 1,
          createdAt: '2026-11-27T00:00:00.000Z',
          updatedAt: '2026-11-27T00:00:00.000Z',
        },
      ],
    },
    docsById: {
      doc_alpha: {
        id: 'doc_alpha',
        spaceId: 'space_alpha',
        title: 'Alpha Notes',
        docJson: {
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Alpha note body' }] }],
        },
        markdownCache: 'Alpha note body',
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
    shareLinks: [
      {
        id: 'share_alpha_1',
        token: 'tok_alpha_remix',
        access: 'view',
        remixable: true,
        createdAt: '2026-11-27T00:00:00.000Z',
      },
    ],
    cardPermissions: {},
  };
}

function makeSpaceB(): MockSpaceState {
  return {
    space: {
      id: 'space_beta',
      name: 'Beta Space',
      icon: 'compass',
      themeKey: 'warm-mango',
      role: 'owner',
      createdAt: '2026-11-27T00:00:00.000Z',
      updatedAt: '2026-11-27T00:00:00.000Z',
    },
    document: {
      version: 3,
      id: 'space_beta',
      name: 'Beta Space',
      entities: {},
      cards: [
        {
          id: 'card_beta_1',
          title: 'Beta Overview',
          icon: 'compass',
          openByDefault: true,
          permissions: { owner: 'shape', editor: 'shape', member: 'use', guest: 'view' },
          views: [
            {
              id: 'view_main',
              title: 'Main',
              kind: 'blocks',
              blocks: [
                {
                  id: 'blk_b1',
                  type: 'rich-text',
                  props: { title: 'Welcome', markdown: 'Beta overview content' },
                },
              ],
            },
          ],
        },
      ],
      docs: {},
      queries: {},
      aiTasks: {},
    },
    desk: {
      openCardIds: ['card_beta_1'],
      minimizedCardIds: [],
      focusedCardId: 'card_beta_1',
      activeViewMap: {},
    },
    recordsByEntity: {},
    docsById: {},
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

test('portability-shortcuts: Pin, Move/Copy Card, Pop-out, Share -> Remix, and Mod+K/Mod+J/Escape shortcuts', async ({
  page,
  context,
  v4Guard,
}) => {
  const spaceA = makeSpaceA();
  const spaceB = makeSpaceB();
  const backend = await installMockBackend(context, {
    spaces: [spaceA, spaceB],
  });

  await page.goto('/?login=1');
  await expect(page.getByRole('heading', { name: 'Alpha Tracker' })).toBeVisible();

  // 1) Pin to Home -> verify Home Pins tray shows it
  await page.getByRole('button', { name: 'Options for Alpha Tracker' }).click();
  await page.getByRole('menuitem', { name: /Pin to Home/i }).click();
  await expect(page.getByRole('region', { name: 'Pinned Cards' })).toBeVisible();
  expect(backend.homePins.length).toBe(1);

  // 2) Copy Card to Beta Space
  await page.getByRole('button', { name: 'Options for Alpha Tracker' }).click();
  await page.getByRole('menuitem', { name: /Copy to Space/i }).click();
  const transferDialog = page.getByRole('dialog');
  await expect(transferDialog).toBeVisible();
  await transferDialog.getByRole('combobox').selectOption('space_beta');
  await transferDialog.getByRole('button', { name: /Copy/i }).click();
  await expect(transferDialog).toBeHidden();
  const betaCards = (backend.spaces.get('space_beta')?.document as { cards: Array<{ title: string }> }).cards;
  expect(betaCards.some((c) => c.title === 'Alpha Tracker')).toBe(true);

  // 3) Keyboard shortcuts: Mod+K opens Quick Jump, Escape closes it
  const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
  await page.keyboard.press(`${mod}+k`);
  const paletteDialog = page.getByRole('dialog', { name: /Quick Jump|Command Palette/i });
  await expect(paletteDialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(paletteDialog).toBeHidden();

  // 4) Mod+J toggles Nebula Chat expanded/collapsed
  const chatTextarea = page.locator('#v3-chat-textarea');
  const initiallyExpanded = await chatTextarea.isVisible();
  await page.keyboard.press(`${mod}+j`);
  if (initiallyExpanded) {
    await expect(chatTextarea).toBeHidden();
  } else {
    await expect(chatTextarea).toBeVisible();
  }
  await page.keyboard.press(`${mod}+j`);
  if (initiallyExpanded) {
    await expect(chatTextarea).toBeVisible();
  } else {
    await expect(chatTextarea).toBeHidden();
  }

  // 5) Typing inside an <input> must NOT trigger global "?" shortcut
  const searchInput = page.getByRole('searchbox', { name: 'Search Tasks' });
  await searchInput.click();
  await page.keyboard.type('?');
  await expect(page.getByRole('dialog', { name: /Keyboard shortcuts/i })).toBeHidden();

  // 6) Pop-out route /popout/:spaceId/:cardId renders standalone Card
  await page.goto('/popout/space_alpha/card_alpha_1');
  await expect(page.getByRole('heading', { name: 'Alpha Tracker' })).toBeVisible();
  await expect(page.getByText('Alpha Task 1').locator('visible=true').first()).toBeVisible();

  // 7) Public Share /s/:token -> Make it yours (Remix) creates an owned copy
  await page.goto('/s/tok_alpha_remix');
  const remixBtn = page.getByRole('button', { name: /Make it yours/i });
  await expect(remixBtn).toBeVisible();
  await remixBtn.click();
  await expect(page.getByRole('button', { name: 'Alpha Space (Remix)' })).toBeVisible();

  v4Guard.assertClean();
});
