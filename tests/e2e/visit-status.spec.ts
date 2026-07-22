// Risk: test-plan.md #4 — HTMX partial regression on the saved-card control
//
// Scenario: a registered user saves an attraction → the status control renders
// with "Want to go" active → clicking "Been there" issues an HTMX POST to
// /attractions/<pk>/status/ → the response swaps #save-btn-<pk> innerHTML in
// place with no navigation → a full reload still shows "Been there" active.
//
// What would make this test red: update_visit_status not persisting the value,
// the partial failing to resolve the active status (the feed annotation
// dropping out of the template's firstof chain), the hx-target and the wrapper
// id drifting apart, or the status not surviving the round trip to the database.
//
// Django integration tests cannot cover this — they never execute the swap.
//
// Seed: seed.spec.ts

import { test, expect } from '@playwright/test';

test('visit status change persists after page reload', async ({ page }) => {
  const username = `statususer${Date.now()}`;
  const password = 'testpass123!';

  // Register a unique test user so parallel runs and re-runs never collide
  await page.goto('/accounts/register/');
  await page.getByLabel('Username:').fill(username);
  await page.getByLabel('Password:', { exact: true }).fill(password);
  await page.getByLabel('Password confirmation:').fill(password);
  await page.getByRole('button', { name: 'Register' }).click();

  // Navigate to the attraction list (registration auto-logs in)
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Discover Kraków' })).toBeVisible();

  // Save the first attraction — the status control only exists on saved cards
  await page.getByRole('button', { name: 'Save' }).first().click();
  await page.waitForURL('/');
  await expect(page.getByText('Saved ✓').first()).toBeVisible();

  const wantToGo = page.getByRole('button', { name: 'Want to go' }).first();
  const beenThere = page.getByRole('button', { name: 'Been there' }).first();

  // A newly saved attraction defaults to want-to-go
  await expect(wantToGo).toHaveAttribute('aria-pressed', 'true');
  await expect(beenThere).toHaveAttribute('aria-pressed', 'false');

  // Click "Been there" — HTMX swaps the control in place, no page navigation.
  // Asserting on the swapped state is the wait: no timeout needed.
  await beenThere.click();
  await expect(beenThere).toHaveAttribute('aria-pressed', 'true');
  await expect(wantToGo).toHaveAttribute('aria-pressed', 'false');

  // KEY ASSERTION: the status survived the round trip to the database.
  // A reload re-renders from the feed annotation, not from the swapped fragment.
  await page.reload();
  await expect(page.getByRole('button', { name: 'Been there' }).first()).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(page.getByRole('button', { name: 'Want to go' }).first()).toHaveAttribute(
    'aria-pressed',
    'false'
  );

  // Cleanup: Django 6+ requires POST to log out — click the Logout button in the header
  await page.getByRole('button', { name: 'Logout' }).click();
  await expect(page.getByRole('heading', { name: 'You have been logged out.' })).toBeVisible();
});
