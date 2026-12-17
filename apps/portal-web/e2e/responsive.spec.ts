import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('phone: the menu is a drawer that opens over the page and closes on navigation', async ({ page }) => {
  await signIn(page);
  await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
  await page.getByRole('button', { name: 'Navigation menu', exact: true }).click();
  await expect(page.locator('.sidebar-backdrop')).toBeVisible();
  await page.getByRole('button', { name: 'API Catalog', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'API Catalog' })).toBeVisible();
  await expect(page.locator('.sidebar')).toHaveClass(/collapsed/);
});

test('phone: the login card fits without page scrolling', async ({ page }) => {
  await page.goto('/login');
  const scrolls = await page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight);
  expect(scrolls).toBe(false);
});
