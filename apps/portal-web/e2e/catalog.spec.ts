import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('API page: scorecard, code samples, mock response and version history', async ({ page }) => {
  await signIn(page);
  await page.goto('/catalog');
  const cards = page.locator('.ant-card-hoverable');
  await expect(cards.first().or(page.getByText('No published APIs yet'))).toBeVisible();
  test.skip((await cards.count()) === 0, 'no published APIs in this environment');

  await expect(cards.first().getByText(/^[A-E] · \d+$/)).toBeVisible(); // governance grade
  await cards.first().click();
  await expect(page.getByRole('navigation').getByRole('link', { name: 'API Catalog' })).toBeVisible(); // breadcrumb

  await page.getByRole('tab', { name: 'Code samples & try it' }).click();
  await expect(page.locator('pre[aria-label$=" sample"]').first()).toContainText('curl -X');
  await page.getByText('Python', { exact: true }).click();
  await expect(page.locator('pre[aria-label$=" sample"]').first()).toContainText('import requests');
  await expect(page.getByText('Mock response')).toBeVisible();

  await page.getByRole('tab', { name: 'Quality' }).click();
  await expect(page.getByText(/Scored against the active governance ruleset/)).toBeVisible();

  await page.getByRole('tab', { name: 'Versions & changes' }).click();
  await expect(page.getByText('this page')).toBeVisible();
});
