import { test, expect } from '@playwright/test';

test('Simplified Chinese is the default and switching languages preserves a paused run', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2027-01-01T05:00:00Z'));
  await page.goto('/');
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN');
  await click('添加入门词库');
  await click('开始今日挑战');
  await expect(page.locator('.face h1')).toHaveText('alleviate');
  await expect(page.locator('.face .meaning')).toHaveText('减轻；缓和');
  await click('记住了，稍后考我');
  await click('暂停挑战');
  await click('设置');
  await page.getByLabel('界面语言').selectOption('en');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await page.reload();
  await expect(page.getByText('RESUME RUN')).toBeVisible();
  await click('Settings');
  await page.getByLabel('Language').selectOption('zh-CN');
  await page.reload();
  await click('继续挑战');
  await expect(page.locator('.queue-line')).toContainText('2 /');
  await click('暂停挑战');
  await click('词库');
  await page.getByLabel('掌握度').selectOption({ label: '蛋' });
  await expect(page.locator('.bank-word')).toHaveCount(20);
  await click('练习');
  await expect(page.getByRole('dialog')).toContainText('自由练习');
  await click('听写');
  await click('开始练习');
  await expect(page.getByLabel('拼写')).toBeVisible();
});
