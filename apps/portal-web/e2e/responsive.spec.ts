import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test('phone: the menu is a drawer that opens over the page and closes on navigation', async ({ page }) => {
  await signIn(page);
  const menu = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(menu).toBeHidden();
  await page.getByRole('button', { name: 'Navigation menu', exact: true }).click();
  await expect(menu).toBeVisible();
  await menu.getByRole('menuitem', { name: 'API Catalog', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'API Catalog' })).toBeVisible();
  await expect(menu).toBeHidden();
});

test('phone: the login card fits without page scrolling', async ({ page }) => {
  await page.goto('/login');
  const scrolls = await page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight);
  expect(scrolls).toBe(false);
});
