import { expect, test, type Page } from '@playwright/test';
import { initialState, mockApi } from './helpers';

const MISSION_ID = 'mission-responsive';

const VIEWPORTS: Array<{ name: string; width: number; height: number }> = [
  { name: '320px', width: 320, height: 720 },
  { name: '360px', width: 360, height: 800 },
  { name: '390px', width: 390, height: 844 },
  { name: '768px', width: 768, height: 1024 },
  { name: '1024px', width: 1024, height: 768 },
  { name: '1280px', width: 1280, height: 800 },
  { name: '1440px', width: 1440, height: 900 },
  { name: 'landscape-mobile', width: 844, height: 390 },
];

const PAGES = [
  { path: '/missions', name: 'Mission Control' },
  { path: '/missions/new', name: 'Create Mission' },
  { path: '/services', name: 'Services' },
  { path: '/activity', name: 'Activity Ledger' },
  { path: '/settings', name: 'Settings' },
];

async function assertNoHorizontalOverflow(page: Page, context: string): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow, `horizontal overflow on ${context}: ${overflow}px`).toBeLessThanOrEqual(1);
}

for (const viewport of VIEWPORTS) {
  test(`no horizontal overflow at ${viewport.name}`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    const state = initialState(MISSION_ID);
    state.missionStatus = 'COMPLETED';
    state.reportReady = true;
    await mockApi(page, MISSION_ID, state);

    for (const { path, name } of PAGES) {
      await page.goto(path);
      await expect(page.locator('main')).toBeVisible();
      await assertNoHorizontalOverflow(page, `${name} @ ${viewport.name}`);
    }

    // Mission Detail carries the densest content: activity, purchased data,
    // receipts table, and the rendered report.
    await page.goto(`/missions/${MISSION_ID}`);
    await expect(page.getByText('Live Agent Activity')).toBeVisible();
    await assertNoHorizontalOverflow(page, `Mission Detail @ ${viewport.name}`);
  });
}

test('mobile drawer: opens, overlays, closes on Escape, and restores focus', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);

  await page.goto('/missions');
  const menuButton = page.getByRole('button', { name: 'Open navigation' });
  await expect(menuButton).toBeVisible();

  await menuButton.click();
  const drawer = page.getByRole('navigation', { name: 'Main navigation' });
  await expect(drawer).toBeVisible();
  await expect(page.getByRole('button', { name: 'Close navigation' }).first()).toBeFocused();

  // Overlay blocks interaction with the page underneath.
  await expect(page.locator('div[aria-hidden="true"].bg-black\\/60')).toBeVisible();

  // Escape closes the drawer (it slides off-canvas) and focus returns.
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => {
      const box = await drawer.boundingBox();
      return box === null || box.x + box.width <= 1;
    })
    .toBe(true);
  await expect(menuButton).toBeFocused();

  // Reopen and close via the overlay click (to the right of the drawer).
  await menuButton.click();
  await page.locator('div[aria-hidden="true"].bg-black\\/60').click({ position: { x: 350, y: 300 } });
  await expect
    .poll(async () => {
      const box = await drawer.boundingBox();
      return box === null || box.x + box.width <= 1;
    })
    .toBe(true);

  // Reopen and close by selecting a nav item.
  await menuButton.click();
  await drawer.getByRole('link', { name: 'Services' }).click();
  await expect(page).toHaveURL(/\/services$/);
});

test('sidebar brand and TESTNET badge fit without overflow on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);

  await page.goto('/missions');
  const badge = page.getByText('TESTNET', { exact: true }).first();
  await expect(badge).toBeVisible();

  // The badge must sit fully inside the sidebar rail.
  const sidebarBox = await page.locator('aside.sidebar').boundingBox();
  const badgeBox = await badge.boundingBox();
  expect(sidebarBox).not.toBeNull();
  expect(badgeBox).not.toBeNull();
  expect((badgeBox!.x + badgeBox!.width) <= sidebarBox!.x + sidebarBox!.width + 0.5).toBe(true);
});
