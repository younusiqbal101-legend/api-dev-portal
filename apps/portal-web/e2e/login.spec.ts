import { expect, test } from '@playwright/test';
import { PASSWORD } from './helpers';

test.describe('login page', () => {
  test('fits the window without scrolling and keeps the demo hint in "Know More"', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    const scrolls = await page.evaluate(() => document.scrollingElement!.scrollHeight > window.innerHeight);
    expect(scrolls).toBe(false);
    await page.getByRole('button', { name: 'Know More' }).click();
    await expect(page.getByText('Demo users')).toBeVisible();
  });

  test('wrong password shows an error and stays on the login page', async ({ page }) => {
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@example.com');
    await page.getByLabel('Password').fill(`${PASSWORD}-wrong`);
    await page.getByRole('button', { name: 'LOGIN' }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test('the password eye appears only after typing', async ({ page }) => {
    await page.goto('/login');
    const password = page.getByLabel('Password');
    await expect(page.locator('.ant-input-password-icon')).toHaveCount(0);
    await password.fill('x');
    await expect(page.locator('.ant-input-password-icon')).toHaveCount(1);
  });
});
