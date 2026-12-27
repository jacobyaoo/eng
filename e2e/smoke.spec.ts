import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { BackupPayload } from '../src/db/backup';

async function home(page: Page, day = '2027-01-01') {
  await page.clock.setFixedTime(new Date(day + 'T05:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('word-dungeon-language','en'));
  await page.goto('/');
  await expect(page.locator('.home')).toBeVisible();
  await expect(page.locator('main')).toHaveJSProperty('scrollWidth', 390);
  await expect(page.locator('.shell')).toHaveJSProperty('clientHeight', 844);
}
async function starter(page: Page) {
  await page.getByText('ADD STARTER DECK').click();
  await expect(page.locator('.tags')).toBeVisible();
  await expect(page.locator('.tiers')).toContainText('Egg20');
}
async function backup(page: Page): Promise<BackupPayload> {
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Back up now' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.json$/);
  return JSON.parse(await readFile(await file.path(), 'utf-8'));
}
async function restore(page: Page, data: BackupPayload) {
  page.once('dialog', (d) => d.accept());
  await page.locator('input[type=file]').setInputFiles({
    name: 'data.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(page.getByText(/Restored 20/)).toBeVisible();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
}
test('offline launch, Egg preview, delayed recall, IndexedDB and backup', async ({
  page,
  context,
}) => {
  await home(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.goto('/offline/study');
  await expect(page.locator('.home')).toBeVisible();
  await starter(page);
  await page.getByText('START DAILY RUN').click();
  await expect(page.locator('.paper-top')).toContainText(/preview/i);
  for (let i = 0; i < 5; i++) await page.getByText('GOT IT · RECALL LATER').click();
  await expect(page.locator('.paper-top')).toContainText(/recall/i);
  await expect(page.locator('.choices button')).toHaveCount(4);
  await page.getByRole('button', { name: /減輕；緩和/ }).click();
  await expect(page.locator('.right')).toContainText('Correct');
  await page.reload();
  await expect(page.getByText('RESUME RUN')).toBeVisible();
  const data = await backup(page);
  expect(data.reviews).toHaveLength(1);
  expect(data.reviews[0].mode).toBe('mcq');
  expect(data.reviews[0].rating).toBe(3);
});
test('Dictation avoids suggestions and fits a reduced viewport', async ({ page }) => {
  await home(page);
  await starter(page);
  const data = await backup(page);
  const word = data.words.find((w) => w.headword === 'stationary')!;
  const card = data.cards.find((c) => c.wordId === word.id)!;
  Object.assign(card.fsrs, {
    reps: 2,
    state: 2,
    stability: 5,
    difficulty: 5,
    due: '2026-12-31T00:00:00Z',
    last_review: '2026-12-30T00:00:00Z',
  });
  await restore(page, data);
  await page.getByText('START DAILY RUN').click();
  const input = page.getByLabel('Spelling');
  await expect(page.locator('.dictation')).toBeVisible();
  for (const [name, value] of Object.entries({
    autocomplete: 'off',
    autocorrect: 'off',
    autocapitalize: 'none',
    spellcheck: 'false',
  }))
    await expect(input).toHaveAttribute(name, value);
  await input.focus();
  await page.setViewportSize({ width: 390, height: 430 });
  await expect(page.locator('.shell')).toHaveJSProperty('clientHeight', 430);
  await expect(input).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.entry button')).toBeInViewport({ ratio: 1 });
});
test('Paper 4 shortcut filters the run and preview leaves it intact', async ({ page }) => {
  await home(page, '2027-03-10');
  await starter(page);
  await page.locator('.oral').click();
  await page.getByLabel('Pause run').click();
  const data = await backup(page);
  expect(data.runState?.activeTagFilter).toEqual(['Speaking']);
  await page.getByText('Preview Ultimate Boss').click();
  await expect(page.locator('dialog .victory')).toBeVisible();
  await page.getByText('Close preview').click();
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await expect(page.getByText('RESUME RUN')).toBeVisible();
});
test('exam eve is a sprint with no new words', async ({ page }) => {
  await home(page, '2027-04-08');
  await starter(page);
  await expect(page.locator('.sprint')).toContainText('0 new words');
  await expect(page.locator('.ultimate')).toContainText('ULTIMATE BOSS');
});
test('manual Gist sync rejects public uploads, merges twice and never backs up the token', async ({
  page,
  context,
}) => {
  await home(page);
  await starter(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const cloud = page.locator('details.cloud');
  await expect(cloud).not.toHaveAttribute('open', '');
  await cloud.locator('summary').click();
  await cloud.getByRole('checkbox').check();
  const id = 'a'.repeat(32),
    secret = 'local-only-sample-token';
  await cloud.getByLabel('Gist ID').fill(id);
  await cloud.getByLabel('GitHub token').fill(secret);
  let content = '',
    writes = 0,
    isPublic = true;
  await context.route('https://api.github.com/gists/' + id, async (route) => {
    const req = route.request();
    if (req.method() === 'PATCH') {
      writes++;
      content = req.postDataJSON().files['word-dungeon.json'].content;
    }
    await route.fulfill({
      json: { id, public: isPublic, files: { 'word-dungeon.json': { content } } },
    });
  });
  page.on('dialog', (d) => d.accept());
  await cloud.getByText('Upload backup').click();
  await expect(cloud.getByRole('status')).toContainText('Public Gists are blocked');
  expect(writes).toBe(0);
  isPublic = false;
  await cloud.getByText('Upload backup').click();
  await expect(cloud.getByRole('status')).toContainText('uploaded');
  expect(writes).toBe(1);
  expect(content).not.toContain(secret);
  const data: BackupPayload = JSON.parse(content);
  data.words.push({ ...data.words[0], headword: 'adventure', id: 'new-word' });
  data.cards.push({ ...data.cards[0], wordId: 'new-word' });
  data.profile.examDate = '2028-01-01';
  content = JSON.stringify(data);
  for (let i = 0; i < 2; i++) {
    await cloud.getByText('Pull & merge').click();
    await expect(cloud.getByRole('status')).toContainText('merged');
  }
  await context.setOffline(true);
  await cloud.getByText('Pull & merge').click();
  await expect(cloud.getByRole('status')).toContainText('Offline');
  const merged = await backup(page);
  expect(merged.words).toHaveLength(21);
  expect(merged.profile.examDate).toBe('2027-04-09');
  expect(merged.profile.cloudBackup?.lastSyncTs).toBeTruthy();
  expect(JSON.stringify(merged)).not.toContain(secret);
});
test('exam eve clear earns the badge and survives reload', async ({ page }) => {
  await home(page, '2027-04-08');
  await starter(page);
  const data = await backup(page);
  const word = data.words.find((w) => w.headword === 'stationary')!;
  const card = data.cards.find((c) => c.wordId === word.id)!;
  Object.assign(card.fsrs, {
    reps: 3,
    state: 2,
    stability: 6,
    difficulty: 5,
    scheduled_days: 6,
    due: '2027-04-08T00:00:00Z',
    last_review: '2027-04-02T00:00:00Z',
  });
  await restore(page, data);
  await page.getByText('START DAILY RUN').click();
  await expect(page.locator('.game-head')).toContainText('ULTIMATE BOSS');
  await page.getByLabel('Spelling').fill('stationary');
  await page.getByLabel('Spelling').press('Enter');
  await expect(page.locator('.twist')).toContainText('No hint bonus · +2 Mult');
  await expect(page.locator('.counter.mult b')).toHaveText('3');
  await page.getByText('FINISH RUN').click();
  await expect(page.locator('.victory')).toBeVisible();
  await page.reload();
  await expect(page.locator('.home .victory')).toBeVisible();
  const after = await backup(page);
  expect(after.runState?.isUltimateBoss).toBe(true);
  expect(after.runState?.totalScore).toBe(93);
  expect(after.profile.bossClearedDay).toBe('2027-04-08');
});

test('Starter actions stay clear of navigation on phones and desktop', async ({ page }) => {
  await home(page);
  await page.evaluate(() => document.fonts.ready);
  const add = page.getByText('ADD STARTER DECK');
  for (const [width, height] of [
    [320, 680],
    [430, 932],
    [1280, 768],
  ]) {
    await page.setViewportSize({ width, height });
    await expect(page.locator('main')).toHaveJSProperty('scrollWidth', width);
    await expect(add).toBeInViewport({ ratio: 1 });
    await add.click({ trial: true });
  }
  await page.getByText('Import your own').click();
  await expect(page.locator('nav [aria-current]')).toHaveText('Import');
});

test('Cloze reveals the answer, then the shop confirms a purchase and advances', async ({
  page,
}) => {
  await home(page);
  await starter(page);
  const data = await backup(page);
  // Four reviews plus the five starter previews make a three-blind run.
  const words = data.words.filter((word) => word.clozeSentence && word.clozeAnswer).slice(0, 4);
  for (const [index, word] of words.entries()) {
    const card = data.cards.find((c) => c.wordId === word.id)!;
    Object.assign(card.fsrs, {
      reps: 5,
      state: 2,
      stability: 32 + index,
      difficulty: 4,
      scheduled_days: 30,
      due: '2026-12-31T00:00:00Z',
      last_review: '2026-12-01T00:00:00Z',
    });
  }
  await restore(page, data);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.getByText('START DAILY RUN').click();
  for (const word of words.slice(0, 3)) {
    await expect(page.locator('.foil .sentence')).toContainText('_____');
    await expect(page.locator('.face')).toHaveCount(0);
    await page.getByLabel('Spelling').fill(word.clozeAnswer!);
    await page.getByLabel('Spelling').press('Enter');
    await expect(page.locator('.sentence strong')).toHaveText(word.clozeAnswer!);
    await page.locator('.next').click();
  }
  await expect(page.locator('.offer')).toHaveCount(3);
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.locator('main')).toHaveJSProperty('scrollWidth', 320);
  await page.getByText('High-Streak', { exact: true }).click();
  await expect(page.getByRole('dialog').getByText(/Need .* more/)).toBeDisabled();
  await page.getByText('Close', { exact: true }).click();
  await page.getByText('Safety Net', { exact: true }).click();
  await expect(page.locator('.slots .mini')).toHaveCount(0);
  await page.getByRole('button', { name: 'Buy for $4' }).click();
  await expect(page.locator('.slots .mini')).toHaveCount(1);
  await page.getByText('NEXT · BIG BLIND').click();
  await expect(page.locator('.game-head')).toContainText('BIG BLIND');
  await expect(page.locator('.slots .mini')).toHaveCount(1);
});

test('Study time survives reload and a wrong answer sends only one vibration', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'vibrate', {
      value: (duration: number) => {
        const root = document.documentElement;
        root.dataset.pulses = (root.dataset.pulses ?? '') + String(duration);
        return true;
      },
    });
  });
  await home(page);
  await starter(page);
  const estimate = page.getByRole('button', { name: /Estimated time/ });
  await estimate.click();
  await expect(page.getByRole('dialog')).toContainText('Multiple choice');
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByText('START DAILY RUN').click();
  await page.locator('.paper-top').waitFor();
  // Use a virtual two-second reading interval without sleeping.
  await page.evaluate(() => {
    const original = performance.now.bind(performance);
    performance.now = () => original() + 2000;
  });
  await page.getByText('GOT IT · RECALL LATER').click();
  await expect(page.locator('.face h1')).not.toHaveText('alleviate');
  await page.reload();
  await estimate.click();
  await expect(page.getByRole('dialog').getByText('Default')).toHaveCount(1);
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await page.getByText('RESUME RUN').click();
  for (let i = 0; i < 4; i++) await page.getByText('GOT IT · RECALL LATER').click();
  await page.locator('.choices button').filter({ hasNotText: /減輕/ }).first().click();
  await expect(page.locator('.wrong')).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('data-pulses', '30');
});

test('filtered practice, missed-word retries and return leave a paused run intact', async ({
  page,
}) => {
  await home(page);
  await starter(page);
  await page.getByText('START DAILY RUN').click();
  await page.getByText('GOT IT · RECALL LATER').click();
  await page.getByLabel('Pause run').click();
  const before = await backup(page);
  await page.getByRole('button', { name: 'Word Bank', exact: true }).click();
  await page.getByLabel('Search words').fill('accessibility');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Dictation', { exact: true }).click();
  await dialog.getByText('START PRACTICE').click();
  await page.getByLabel('Spelling').fill('incorrect');
  await page.getByLabel('Spelling').press('Enter');
  await page.getByText('FINISH PRACTICE').click();
  await expect(page.locator('.result-grid')).toContainText('0/1');
  await page.getByRole('heading', { name: 'MISSED WORDS' }).click();
  await expect(page.locator('.mistakes details')).toContainText('accessibility');
  await page.getByText('Practise missed words').click();
  await page.getByLabel('Spelling').fill('accessibility');
  await page.getByLabel('Spelling').press('Enter');
  await page.getByText('FINISH PRACTICE').click();
  await expect(page.locator('.result-grid')).toContainText('1/1');
  await page.getByText('BACK TO WORD BANK').click();
  await expect(page.getByLabel('Search words')).toHaveValue('accessibility');
  const after = await backup(page);
  expect(after.runState).toEqual(before.runState);
  expect(after.reviews).toEqual(before.reviews);
  expect(after.cards).toEqual(before.cards);
  expect(after.profile.xp).toEqual(before.profile.xp);
  await page.getByRole('button', { name: 'Home', exact: true }).click();
  await page.getByText('RESUME RUN').click();
  await expect(page.locator('.queue-line')).toContainText('Card 2');
});
test('zero due on exam eve allows a boss trial with no saved progress', async ({ page }) => {
  await home(page, '2027-04-08');
  await starter(page);
  await page.getByText('FREE PRACTICE').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Boss trial').click();
  await dialog.getByText('START PRACTICE').click();
  await expect(page.locator('.game-head')).toContainText('BOSS TRIAL');
  await page.locator('.choices button').first().click();
  await expect(page.locator('.next')).toBeVisible();
  await page.getByLabel('Exit practice').click();
  const data = await backup(page);
  expect(data.reviews).toHaveLength(0);
  expect(data.profile.bossClearedDay).toBeUndefined();
  expect(data.runState).toBeFalsy();
});

test('word bank stars and recent graded misses are filterable and independent of FSRS', async ({
  page,
}) => {
  await home(page);
  await starter(page);
  const data = await backup(page);
  const word = data.words.find((w) => w.headword === 'accessibility')!;
  data.reviews.push({
    id: 'miss1',
    wordId: word.id,
    day: '2026-12-31',
    ts: Date.parse('2026-12-31T05:00Z'),
    mode: 'mcq',
    rating: 1,
  });
  await restore(page, data);
  await page.getByRole('button', { name: 'Word Bank', exact: true }).click();
  await page.getByText('Missed · 7d').click();
  await expect(page.locator('.bank-word')).toHaveCount(1);
  await page.locator('.bank-word summary').click();
  await expect(page.locator('.schedule')).toContainText('New');
  const star = page.getByRole('button', { name: 'Star accessibility', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.reload();
  await page.getByRole('button', { name: 'Word Bank', exact: true }).click();
  await page.getByRole('button', { name: 'Starred', exact: true }).click();
  await expect(page.locator('.bank-word')).toHaveCount(1);
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Practice', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('1 WORD IN SELECTION');
  await page.keyboard.press('Escape');
  const after = await backup(page);
  expect(after.cards.find((c) => c.wordId === word.id)).toEqual({
    ...data.cards.find((c) => c.wordId === word.id),
    starred: true,
  });
  expect(after.reviews).toEqual(data.reviews);
});

test('a damaged backup never prompts for replacement, and a cancelled restore preserves a paused run', async ({
  page,
}) => {
  await home(page);
  await starter(page);
  await page.getByText('START DAILY RUN').click();
  await page.getByText('GOT IT · RECALL LATER').click();
  await page.getByLabel('Pause run').click();
  const data = await backup(page);
  const load = (payload: unknown) =>
    page.locator('input[type=file]').setInputFiles({
      name: 'restore.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(payload)),
    });
  const messages: string[] = [];
  const dismiss = async (d: import('@playwright/test').Dialog) => {
    messages.push(d.message());
    await d.dismiss();
  };
  page.on('dialog', dismiss);
  await load({ ...data, cards: data.cards.slice(1) });
  await expect(page.getByText(/Local data is unchanged/)).toBeVisible();
  expect(messages).toHaveLength(0);
  await load(data);
  await expect(page.getByText(/Restore cancelled/)).toBeVisible();
  expect(messages[0]).toContain('20 words');
  expect(messages[0]).toContain('saved run');
  page.off('dialog', dismiss);
  const after = await backup(page);
  expect(after.cards).toEqual(data.cards);
  expect(after.runState).toEqual(data.runState);
  await restore(page, data);
  await page.getByText('RESUME RUN').click();
  await expect(page.locator('.queue-line')).toContainText('Card 2');
});

test('study stats stay honest when empty, include only graded answers and link directly to misses', async ({
  page,
}) => {
  await home(page);
  await page.getByRole('button', { name: 'Stats', exact: true }).click();
  const stats = page.getByRole('dialog');
  await expect(stats).toContainText('Finish a graded card');
  await expect(stats.locator('.stats-overview b')).toHaveText(['0', '—', '0 / 7']);
  await page.keyboard.press('Escape');
  await starter(page);
  const data = await backup(page);
  const names = ['alleviate', 'stationary', 'accessibility'];
  for (const [i, headword] of names.entries()) {
    const word = data.words.find((w) => w.headword === headword)!;
    const card = data.cards.find((c) => c.wordId === word.id)!;
    Object.assign(card.fsrs, {
      reps: 1,
      state: 2,
      stability: 5,
      difficulty: 4,
      due: i === 2 ? '2026-12-31T05:00:00Z' : '2027-01-02T05:00:00Z',
    });
    if (i !== 2) {
      card.lastLoggedDay = '2027-01-01';
      data.reviews.push({
        wordId: word.id,
        mode: i === 0 ? 'mcq' : 'cloze',
        day: '2027-01-01',
        id: 'r' + i,
        rating: i === 0 ? 1 : 2,
        ts: Date.parse('2027-01-01T05:00:00Z'),
        durationMs: 5000,
        xpEarned: i === 0 ? 0 : 5,
      });
    }
  }
  await restore(page, data);
  await page.getByRole('button', { name: /day streak/ }).click();
  await expect(stats.locator('.stats-overview b')).toHaveText(['2', '50%', '1 / 7']);
  await expect(stats.locator('.stats-day')).toContainText('1 hinted');
  await expect(stats.locator('.week-earnings')).toContainText('10s');
  await stats.getByText('Next 7 days').click();
  await expect(stats.locator('.stats-overview b')).toHaveText(['3', '1', '1']);
  await page.setViewportSize({ width: 320, height: 680 });
  await expect(stats).toHaveJSProperty('scrollWidth', 294);
  await stats.getByRole('button', { name: '2027-01-02, 2 scheduled' }).click();
  await expect(stats.locator('.stats-day')).toContainText('2 reviews due');
  await stats.getByText('Review missed words (1)').click();
  await expect(page.locator('.bank-word')).toHaveCount(1);
  await expect(page.locator('.bank-word')).toContainText('alleviate');
  await expect(page.getByRole('button', { name: 'Missed · 7d' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});
