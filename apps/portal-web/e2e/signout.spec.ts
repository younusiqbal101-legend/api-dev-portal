import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, signIn } from './helpers';

/**
 * Signing out and back in (auth/signOutState.ts, RequireRole.tsx, LoginPage.tsx):
 *  - after an intentional sign-out the next account lands on the dashboard, never back on a page the previous account
 *    was on and the new one may not be allowed to see (the "Not authorised" screen bug);
 *  - the login form reflects the account that signed out (pre-filled), or is blank after "Switch account";
 *  - a plain logged-out visit to a protected link still returns there after logging in.
 */

const welcome = (page: Page) => page.getByRole('heading', { name: /^Welcome,/ });

async function formLogin(page: Page, email: string) {
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'LOGIN' }).click();
}

async function signOut(page: Page, which: 'Sign out' | 'Switch account' = 'Sign out') {
  await page.getByRole('button', { name: 'Open profile' }).click();
  await page.getByRole('button', { name: which }).click();
  await expect(page).toHaveURL(/\/login$/);
}

test('admin signs out on an admin page, then logs in as designer and lands on the dashboard', async ({ page }) => {
  await signIn(page); // admin (token from global setup)
  await page.goto('/admin/users');
  await expect(page.getByRole('heading', { name: 'Users & roles' })).toBeVisible();

  await signOut(page);
  // bug 2: the form reflects the account that just signed out
  await expect(page.getByLabel('Email')).toHaveValue('admin@example.com');

  await formLogin(page, 'designer@example.com');
  // bug 1: not sent back to /admin/users (which the designer cannot see)
  await expect(welcome(page)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText('Not authorised')).toHaveCount(0);
});

test('Switch account leaves the login email blank', async ({ page }) => {
  await signIn(page);
  await signOut(page, 'Switch account');
  await expect(page.getByLabel('Email')).toHaveValue('');
});

test('a logged-out visit to a protected link returns there after logging in', async ({ page }) => {
  await page.goto('/admin/users'); // not signed in -> bounced to the login page
  await expect(page).toHaveURL(/\/login/);
  await formLogin(page, 'admin@example.com'); // admin may see it
  await expect(page.getByRole('heading', { name: 'Users & roles' })).toBeVisible({ timeout: 15_000 });
});
