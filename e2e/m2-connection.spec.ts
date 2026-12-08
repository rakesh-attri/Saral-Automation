import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ConnectionSchema, type Connection } from '@saral/model';
import { MemorySecretStore, connect, fetchOrgInfo } from '@saral/metadata';
import { launchLoggedIn } from '@saral/engine';

/**
 * M2: connect to the Dev org, then open Lightning home logged in via frontdoor.jsp.
 * Uses SARAL_SF_CLI_ALIAS (a `sf org login web --alias …` session) when set, else OAuth JWT:
 * SARAL_SF_CLIENT_ID, SARAL_SF_USERNAME, SARAL_SF_JWT_KEY_FILE (+ optional SARAL_SF_LOGIN_URL).
 */
const e = (k: string) => process.env[`SARAL_SF_${k}`] || undefined;

function connectionFromEnv(): Connection | string {
  const alias = e('CLI_ALIAS');
  if (alias) return ConnectionSchema.parse({ name: 'E2E', auth: 'sfCli', alias });
  const clientId = e('CLIENT_ID');
  const username = e('USERNAME');
  const certPath = e('JWT_KEY_FILE');
  if (clientId && username && certPath)
    return ConnectionSchema.parse({
      name: 'E2E',
      auth: 'oauthJwt',
      clientId,
      username,
      certPath,
      loginUrl: e('LOGIN_URL') ?? 'https://login.salesforce.com',
    });
  return 'Set SARAL_SF_CLI_ALIAS, or SARAL_SF_CLIENT_ID + SARAL_SF_USERNAME + SARAL_SF_JWT_KEY_FILE';
}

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
