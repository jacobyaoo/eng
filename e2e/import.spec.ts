import { expect, test, type Page } from '@playwright/test';
import { utils, write } from 'xlsx';
import { readFile } from 'node:fs/promises';

async function openImport(page: Page) {
  await page.clock.setFixedTime(new Date('2027-01-01T05:00:00Z'));
  await page.addInitScript(() => localStorage.setItem('word-dungeon-language','en'));
  await page.goto('/');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
}

test('pasted lists have the same preview and import results, including duplicate words and blank cells', async ({
  page,
}) => {
  await openImport(page);
  await page.setViewportSize({ width: 320, height: 680 });
  const input = page.getByLabel('Paste words');
  await input.fill(
    '英文,詞性,中文,例句\naddress,v.,處理,"To address this issue, we need action."\nAddress,n.,地址,\n,,空白,',
  );
  await page.getByText('MAP COLUMNS').click();
  await expect(page.locator('.import-counts b')).toHaveText(['1', '1', '1']);
  await expect(page.locator('main')).toHaveJSProperty('scrollWidth', 320);
  await page.getByLabel('Batch tags').fill('Unit 9, Speaking');
  await page.getByText('Preview ↓').click();
  await expect(page.getByText('IMPORT WORDS')).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.import-example')).toContainText('處理');
  await expect(page.locator('.import-example')).toContainText('地址');
  await page.getByText('IMPORT WORDS').click();
  await expect(page.getByRole('status')).toContainText('1 new word · 1 merged row · 1 skipped');
  await page.getByText('Open Word Bank').click();
  await expect(page.locator('.bank-word')).toHaveCount(1);
  await page.locator('.bank-word summary').click();
  await expect(page.locator('.word-detail')).toContainText('Unit 9');
  await expect(page.locator('blockquote')).toHaveText('To address this issue, we need action.');
});

test('Excel opens a selected sheet offline and the CSV template is available offline', async ({
  page,
  context,
}) => {
  await openImport(page);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  const download = page.waitForEvent('download');
  await page.getByText('CSV template').click();
  expect(await readFile(await (await download).path(), 'utf8')).toContain('clozeAnswer');
  const book = utils.book_new();
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['word', 'meaning'],
      ['apple', '蘋果'],
    ]),
    'Fruit',
  );
  utils.book_append_sheet(
    book,
    utils.aoa_to_sheet([
      ['term', '學期'],
      ['debate', '辯論'],
    ]),
    'School',
  );
  await page.getByLabel('Import file').setInputFiles({
    name: 'school.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: write(book, { type: 'buffer', bookType: 'xlsx' }),
  });
  await expect(page.locator('.import-check')).toContainText('apple');
  await page
    .getByRole('combobox', { name: 'Sheet', exact: true })
    .selectOption({ label: 'School' });
  await expect(page.locator('.import-check')).toContainText('debate');
  await expect(page.locator('.import-counts b')).toHaveText(['2', '0', '0']);
  await page.getByText('IMPORT WORDS').click();
  await page.getByText('Open Word Bank').click();
  await expect(page.locator('.bank-word')).toHaveCount(2);
  await expect(page.locator('.bank-list')).not.toContainText('apple');
});

test('manual entry merges with a starred card and keeps its original example', async ({ page }) => {
  await openImport(page);
  async function add(meaning: string, example: string) {
    await page.getByText('One word', { exact: true }).click();
    await page.getByLabel('English word').fill('concert');
    await page.getByLabel('Chinese meaning').fill(meaning);
    await page.getByLabel('Example').fill(example);
    await page.getByText('PREVIEW WORD').click();
  }
  await add('音樂會', 'I went to a concert.');
  await page.getByText('IMPORT WORDS').click();
  await page.getByText('Open Word Bank').click();
  const star = page.getByRole('button', { name: 'Star concert', exact: true });
  await star.click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Import', exact: true }).click();
  await add('協調', 'We worked in concert.');
  await expect(page.locator('.import-counts b')).toHaveText(['0', '1', '0']);
  await page.getByText('IMPORT WORDS').click();
  await page.getByText('Open Word Bank').click();
  await expect(star).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.bank-word summary').click();
  await expect(page.locator('blockquote')).toHaveText([
    'I went to a concert.',
    'We worked in concert.',
  ]);
});
