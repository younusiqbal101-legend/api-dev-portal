import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test.beforeEach(async ({ page }) => signIn(page));

test('dashboard: quick actions and number tiles open their pages', async ({ page }) => {
  await expect(page.getByRole('region', { name: 'Quick actions' }).getByRole('link')).not.toHaveCount(0);
  await page.getByRole('link', { name: /APIs in catalog/ }).click();
  await expect(page.getByRole('heading', { name: 'API Catalog' })).toBeVisible();
});

test('header search finds pages and jumps on Enter', async ({ page }) => {
  await page.keyboard.press('Control+K');
  await page.keyboard.type('audit');
  await expect(page.locator('.ant-select-dropdown')).toContainText('Audit Log');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/admin\/audit$/);
});

test('side menu: collapses to an icon rail, remembers it, and pages can be added to favorites', async ({ page }) => {
  const toggle = page.getByRole('button', { name: 'Navigation menu', exact: true });
  const rail = page.locator('aside[aria-label="Main navigation"]');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(rail).toHaveClass(/ant-layout-sider-collapsed/);
  await page.reload();
  await expect(rail).toHaveClass(/ant-layout-sider-collapsed/);
  await toggle.click();
  await expect(rail).not.toHaveClass(/ant-layout-sider-collapsed/);

  const favorites = page.getByRole('region', { name: 'Favorites' });
  await page.getByRole('button', { name: 'More options for Audit Log' }).click();
  await page.getByRole('menuitem', { name: 'Add to favorites' }).click();
  await expect(favorites.getByRole('listitem')).toHaveCount(1);
  await expect(favorites).toContainText('Audit Log');
  await expect(favorites).toContainText('Administration');

  // Remembered after a reload, and removed again with the blue star
  await page.reload();
  await favorites.getByRole('button', { name: 'Remove Audit Log from favorites' }).click();
  await expect(favorites.getByRole('listitem')).toHaveCount(0);
});

test('appearance: the dark theme applies everywhere and survives a reload', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings and utilities' }).click();
  await page.getByRole('menuitem', { name: 'Appearance' }).click();
  await page.getByRole('dialog').getByText('Dark', { exact: true }).click();
  await expect(page.getByText('Color theme preference saved')).toBeVisible();
  await expect(page.locator('.shell')).toHaveClass(/dark-mode/);
  await page.keyboard.press('Escape');
  await page.reload();
  await expect(page.locator('.shell')).toHaveClass(/dark-mode/);
  await page.getByRole('button', { name: 'Settings and utilities' }).click();
  await page.getByRole('menuitem', { name: 'Appearance' }).click();
  await page.getByRole('dialog').getByText('Light', { exact: true }).click();
  await expect(page.locator('.shell')).not.toHaveClass(/dark-mode/);
});

test('keyboard shortcuts: ? lists them, / searches, G then N opens notifications', async ({ page }) => {
  await page.locator('main').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('?');
  const shortcuts = page.getByRole('dialog', { name: 'Configure keyboard shortcuts' });
  await expect(shortcuts).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(shortcuts).toBeHidden();
  await page.keyboard.press('g');
  await page.keyboard.press('n');
  const panel = page.getByRole('region', { name: 'Notifications' });
  await expect(panel).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await page.keyboard.press('/');
  await expect(page.getByRole('combobox', { name: /Search pages/ })).toBeFocused();
});

test('notifications and profile menus open from the top bar', async ({ page }) => {
  await page.getByRole('button', { name: /^Notifications/ }).click();
  await expect(page.getByRole('region', { name: 'Notifications' })).toBeVisible();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
});

test('keyboard users can skip straight to the content', async ({ page }) => {
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
});

test('admin sees portal analytics', async ({ page }) => {
  await page.getByRole('menuitem', { name: 'Portal Analytics', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Portal analytics' })).toBeVisible();
  await expect(page.getByText('Onboarding funnel')).toBeVisible();
});
