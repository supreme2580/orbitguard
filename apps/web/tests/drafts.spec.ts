import { expect, test } from '@playwright/test';
import { USER_PROMPT, initialState, mockApi } from './helpers';

const MISSION_ID = 'mission-draft';

/**
 * Drafts must be openable and editable without duplicating the mission:
 * the same mission ID is preserved through editing and approval.
 */
test('draft appears in the list, opens for editing, and saves without duplicating', async ({
  page,
}) => {
  const state = initialState(MISSION_ID);
  await mockApi(page, MISSION_ID, state);

  // Mission Control shows the draft with a clear editable status and action.
  await page.goto('/missions');
  await expect(page.getByText('Draft · editable').first()).toBeVisible();
  const editLink = page.getByRole('link', { name: 'Edit' }).first();
  await expect(editLink).toHaveAttribute('href', `/missions/new?draft=${MISSION_ID}`);

  // Opening the draft restores the original prompt and budget.
  await editLink.click();
  await expect(page).toHaveURL(new RegExp(`/missions/new\\?draft=${MISSION_ID}`));
  await expect(page.getByRole('heading', { name: 'Edit draft mission' })).toBeVisible();
  await expect(page.locator('#goal')).toHaveValue(USER_PROMPT);
  await expect(page.locator('#totalBudget')).toHaveValue('0.01');

  // Editing and saving updates the SAME mission via PATCH — no new create.
  const updatedPrompt = `${USER_PROMPT} Include transit conditions if available.`;
  await page.locator('#goal').fill(updatedPrompt);
  await page.locator('#totalBudget').fill('0.02');
  await page.getByRole('button', { name: 'Save changes' }).click();

  await expect(page).toHaveURL(new RegExp(`/missions/${MISSION_ID}/approval$`));
  expect(state.createBody).toBeNull(); // never created a duplicate
  expect(state.patchedIds).toEqual([MISSION_ID]);
  expect(state.patchBodies[0]).toMatchObject({
    goal: updatedPrompt,
    totalBudgetUsdc: '0.02',
  });
  // No key material is persisted with the draft.
  expect(JSON.stringify(state.patchBodies)).not.toContain('nvapi');

  // The approval page shows the updated prompt and can proceed to approval.
  await expect(page.getByText('Your mission (as you wrote it)')).toBeVisible();
  await page.getByRole('button', { name: 'Approve mission' }).click();
  await expect(page).toHaveURL(new RegExp(`/missions/${MISSION_ID}$`));
});
