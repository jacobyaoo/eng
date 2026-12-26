import { test, expect, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { BackupPayload } from '../src/db/backup';

async function home(page: Page, day = '2027-01-01') {
  await page.clock.setFixedTime(new Date(day + 'T05:00:00Z'));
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
  data.cards[0].shiny = true;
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
  expect(merged.cards.find((c) => c.wordId === data.cards[0].wordId)?.shiny).toBe(true);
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
  await expect(page.locator('.counter.mult b')).toHaveText('3');
  await expect(page.getByLabel('Boss health')).toHaveAttribute('value', '0');
  await page.getByText('FINISH RUN').click();
  await expect(page.locator('.victory')).toBeVisible();
  await page.reload();
  await expect(page.locator('.home .victory')).toBeVisible();
});

test('eligible Shiny upgrade is saved once and visible in the collection', async ({ page }) => {
  await home(page);
  await starter(page);
  const data = await backup(page);
  const word = data.words.find((w) => w.headword === 'stationary')!;
  const card = data.cards.find((c) => c.wordId === word.id)!;
  Object.assign(card.fsrs, {
    reps: 5,
    state: 2,
    stability: 35,
    difficulty: 5,
    scheduled_days: 21,
    due: '2026-12-31T00:00:00Z',
    last_review: '2026-12-10T00:00:00Z',
  });
  await restore(page, data);
  await page.getByText('START DAILY RUN').click();
  await page.getByLabel('Spelling').fill('stationary');
  await page.evaluate(() => {
    Math.random = () => 0.01;
  });
  await page.getByLabel('Spelling').press('Enter');
  await expect(page.getByText(/SHINY UNLOCKED/)).toBeVisible();
  await page.reload();
  const result = await backup(page);
  expect(result.cards.find((c) => c.wordId === word.id)?.shiny).toBe(true);
  expect(result.reviews).toHaveLength(1);
  await page.getByRole('button', { name: 'Word Bank', exact: true }).click();
  await page.getByLabel('Mastery').selectOption('Shiny');
  await expect(page.locator('details.iridescent')).toHaveCount(1);
});
test('weakest drill pays no XP and does not reschedule due cards', async ({ page }) => {
  await home(page, '2027-04-01');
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
    due: '2027-04-01T00:00:00.000Z',
    last_review: '2027-03-26T00:00:00.000Z',
  });
  await restore(page, data);
  await page.locator('.drill').click();
  await page.getByLabel('Spelling').fill('stationary');
  await page.getByLabel('Spelling').press('Enter');
  await expect(page.locator('.next')).toBeVisible();
  await page.reload();
  const result = await backup(page);
  expect(result.profile.xp).toBe(data.profile.xp);
  expect(result.reviews).toHaveLength(0);
  expect(result.cards.find((c) => c.wordId === word.id)).toEqual(card);
});
test('Boss hint gives Hard without no-hint bonus', async ({ page }) => {
  await home(page, '2027-04-08');
  await starter(page);
  const data = await backup(page);
  const word = data.words.find((w) => w.headword === 'alleviate')!;
  const card = data.cards.find((c) => c.wordId === word.id)!;
  Object.assign(card.fsrs, {
    reps: 1,
    state: 2,
    stability: 1,
    difficulty: 5,
    scheduled_days: 1,
    due: '2027-04-08T00:00:00.000Z',
    last_review: '2027-04-07T00:00:00.000Z',
  });
  await restore(page, data);
  await page.getByText('START DAILY RUN').click();
  await page.getByRole('button', { name: 'Hint', exact: true }).click();
  await page.getByRole('button', { name: /減輕；緩和/ }).click();
  await expect(page.locator('.score-caption')).toContainText('× 1 = 11');
  await expect(page.getByRole('status')).toContainText('Hard');
});
