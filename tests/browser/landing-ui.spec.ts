import { expect, test } from '@playwright/test';

test.describe('public landing page', () => {
  test('root route explains the product and says it is early access', async ({ page }) => {
    await page.goto('/');

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByText('Early access').first()).toBeVisible();
    await expect(page.getByText('Coming soon')).toHaveCount(0);
    await expect(page.getByRole('heading')).toHaveText(
      'A memory graph for the stories you tell out loud.',
    );
    await expect(
      page.getByText('Apple Pie records your voice memories so you can revisit them later.'),
    ).toBeVisible();
    await expect(page.getByText('Record', { exact: true })).toBeVisible();
    await expect(page.getByText('Generate', { exact: true })).toBeVisible();
  });

  test('a signed-out visitor can sign in or explore the sample map', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('link', { name: 'Open your universe' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Sign in with Google' }).click();
    await expect(page).toHaveURL(/\/auth\?returnTo=%2Funiverse$/);
    await expect(page.getByText('Continue with Google')).toBeVisible();

    await page.goto('/');
    await page.getByRole('link', { name: 'Explore the sample map' }).click();
    await expect(page).toHaveURL(/\/universe$/);
    await expect(page.getByText('Sample data').first()).toBeVisible();
  });

  test('the landing page carries no app chrome', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.getByLabel('Search memories')).toHaveCount(0);
    await expect(page.getByLabel('Start recording')).toHaveCount(0);
  });
});
