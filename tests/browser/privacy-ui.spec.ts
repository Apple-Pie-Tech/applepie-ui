import { expect, test } from '@playwright/test';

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
});
