import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ConnectionSchema } from '@saral/model';
import { MemorySecretStore, connect, fetchOrgInfo, storeSecrets } from '@saral/metadata';
import { launchLoggedIn } from '@saral/engine';

/**
 * M2: connect to the Dev org with SARAL_SF_* credentials, then open Lightning home logged in
 * via frontdoor.jsp (no password typing). Secrets come from env, held in memory only.
 */
const env = {
  username: process.env['SARAL_SF_USERNAME'],
  password: process.env['SARAL_SF_PASSWORD'],
  token: process.env['SARAL_SF_TOKEN'] ?? '',
  loginUrl: process.env['SARAL_SF_LOGIN_URL'] ?? 'https://login.salesforce.com',
};

test.skip(
  !env.username || !env.password,
  'Set SARAL_SF_USERNAME and SARAL_SF_PASSWORD (and SARAL_SF_TOKEN)',
);

test('connects and opens Lightning home logged in', async () => {
  const conn = ConnectionSchema.parse({
    name: 'E2EDev',
    auth: 'password',
    loginUrl: env.loginUrl,
    username: env.username,
  });
  const secrets = new MemorySecretStore();
  await storeSecrets(conn, secrets, { password: env.password ?? '', securityToken: env.token });

  const { session, conn: sf } = await connect(conn, secrets);
  const org = await fetchOrgInfo(sf, conn.apiVersion);
  expect(org.orgId).toMatch(/^00D/);
  expect(org.username.toLowerCase()).toBe(env.username?.toLowerCase());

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
    await expect(browser.page).not.toHaveURL(/login\.salesforce\.com|\/\?ec=302/);
  } finally {
    await browser.context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
