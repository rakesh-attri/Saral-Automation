import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MemorySecretStore, connect, fetchOrgInfo } from '@saral/metadata';
import { launchLoggedIn } from '@saral/engine';
import { connectionFromEnv } from './env';

/** M2: connect to the Dev org, then open Lightning home logged in via frontdoor.jsp. */
const conn = connectionFromEnv();

test('connects and opens Lightning home logged in', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;

  const { session, conn: sf } = await connect(conn, new MemorySecretStore(), {
    projectRoot: process.cwd(),
  });
  const org = await fetchOrgInfo(sf, conn.apiVersion);
  expect(org.orgId).toMatch(/^00D/);
  console.log(`Connected (${conn.auth}): ${org.orgName} ${org.orgId} as ${org.username}`);

  const profile = await mkdtemp(join(tmpdir(), 'saral-e2e-'));
  const browser = await launchLoggedIn(session, {
    userDataDir: profile,
    headless: process.env['SARAL_E2E_HEADED'] !== '1',
  });
  try {
    await expect(browser.page).toHaveURL(/\/lightning\/page\/home/);
    await expect(
      browser.page.locator('one-app-nav-bar, .slds-global-header').first(),
    ).toBeVisible();
  } finally {
    await browser.context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
