import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, signIn } from './helpers';

/** Sign-in across tabs (auth/tabSession.ts): one account per tab, sign-out per account, Switch account per tab. */

const welcome = (page: Page) => page.getByRole('heading', { name: /^Welcome,/ });

async function accountButton(page: Page, name: 'Sign out' | 'Switch account') {
  await page.getByRole('button', { name: 'Open profile' }).click();
  await page.getByRole('button', { name }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/** A new tab in the same browser: no token of its own, so it takes the sign-in of an open tab. */
async function newTab(page: Page) {
  const tab = await page.context().newPage();
  await tab.goto('/');
  await expect(welcome(tab)).toBeVisible({ timeout: 15_000 });
  return tab;
}

test('a new tab takes the sign-in of the open tab', async ({ page }) => {
  await signIn(page);
  const tab = await newTab(page);
  await expect(welcome(tab)).toHaveText(await welcome(page).innerText());
});

test('Switch account and Sign out leave tabs of another account signed in', async ({ page }) => {
  await signIn(page); // admin
  const adminWelcome = await welcome(page).innerText();

  // Second tab: Switch account signs out only this tab
  const tab = await newTab(page);
  await accountButton(tab, 'Switch account');
  await expect(welcome(page)).toHaveText(adminWelcome);

  await tab.getByLabel('Email').fill('designer@example.com');
  await tab.getByLabel('Password').fill(PASSWORD);
  await tab.getByRole('button', { name: 'LOGIN' }).click();
  await expect(welcome(tab)).toBeVisible({ timeout: 15_000 });
  await expect(welcome(tab)).not.toHaveText(adminWelcome);

  // Signing out the designer leaves the admin tab signed in
  await accountButton(tab, 'Sign out');
  await page.bringToFront();
  await page.getByRole('button', { name: 'Open profile' }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(welcome(page)).toHaveText(adminWelcome);
});

test('Sign out signs out every tab of the same account', async ({ page }) => {
  await signIn(page);
  const tab = await newTab(page);
  await accountButton(page, 'Sign out');
  await expect(tab).toHaveURL(/\/login/, { timeout: 10_000 });
});
