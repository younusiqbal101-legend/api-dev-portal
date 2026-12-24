import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

test.describe('API lifecycle tracker', () => {
  test('lists every API and draws the selected journey as a graph', async ({ page }) => {
    await signIn(page);
    await page.getByRole('menuitem', { name: 'API Lifecycle', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'API Lifecycle' })).toBeVisible();

    await page.getByRole('radio', { name: /^All/ }).click();
    const first = page.locator('section[aria-label="APIs"] [role="button"]').first();
    await expect(first).toBeVisible();
    await first.click();
    await expect(page).toHaveURL(/\/lifecycle\/[0-9a-f-]{36}$/);

    const graph = page.getByRole('list', { name: /API journey/ });
    await expect(graph.getByRole('listitem').first()).toContainText('Design drafted');
    await expect(page.locator('.jg-svg circle').first()).toBeVisible();
    await expect(page.getByRole('list', { name: /^Milestones/ })).toBeVisible();

    // Upcoming steps can be hidden.
    const rows = await graph.getByRole('listitem').count();
    const pending = await page.locator('.jg-row.is-pending').count();
    await page.getByRole('switch').click();
    await expect(graph.getByRole('listitem')).toHaveCount(rows - pending);
  });

  test('the design page has a Journey tab', async ({ page }) => {
    await signIn(page);
    await page.goto('/lifecycle');
    await page.getByRole('radio', { name: /^All/ }).click();
    await page.locator('section[aria-label="APIs"] [role="button"]').first().click();
    await page.getByRole('link', { name: 'Open design' }).click();
    await page.getByRole('tab', { name: 'Journey' }).click();
    await expect(page.getByRole('list', { name: /API journey/ })).toBeVisible();
  });
});
