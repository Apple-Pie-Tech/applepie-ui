import { expect, test } from '@playwright/test';

import { primeSignedInSession } from './helpers/auth';

test.describe('public privacy policy', () => {
  test('/privacy is readable signed out and names the deletion contact', async ({ page }) => {
    await page.goto('/privacy');

    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByRole('heading', { name: 'Privacy policy' })).toBeVisible();
    await expect(page.getByText('Deleting your data')).toBeVisible();
    const contact = page.getByRole('link', { name: 'privacy@trigub.tech' });
    await expect(contact).toBeVisible();
    await expect(contact).toHaveAttribute('href', /^mailto:privacy@trigub\.tech/);
    await expect(page.getByRole('tab')).toHaveCount(0);
  });

  test('the account screen links to the policy, signed out', async ({ page }) => {
    await page.goto('/account');

    await page.getByRole('link', { name: 'Privacy policy' }).click();
    await expect(page).toHaveURL(/\/privacy$/);
    await expect(page.getByText('Deleting your data')).toBeVisible();
  });

  test('the account screen links to the policy, signed in', async ({ page }) => {
    await primeSignedInSession(page, '/account');

    await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await page.getByRole('link', { name: 'Privacy policy' }).click();
    await expect(page).toHaveURL(/\/privacy$/);
  });
});
