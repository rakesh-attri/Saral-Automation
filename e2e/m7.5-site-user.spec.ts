import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MemorySecretStore, connect } from '@saral/metadata';
import { launchAsUser, resolveRunAsUser } from '@saral/engine';
import { connectionFromEnv } from './env';

/**
 * F026 Experience Cloud site user: a Run as user connection with `site` opens the site's home page
 * signed in as a site member. Needs Digital Experiences enabled, a site, and a member user:
 * SARAL_SF_SITE (site name) and SARAL_SF_SITE_USER (member username). Skipped without them.
 */
const conn = connectionFromEnv();
const site = process.env['SARAL_SF_SITE'];
const member = process.env['SARAL_SF_SITE_USER'];

test('Run as user into an Experience Cloud site', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  test.skip(
    !site || !member,
    'Set SARAL_SF_SITE and SARAL_SF_SITE_USER (needs an Experience Cloud site)',
  );
  if (typeof conn === 'string' || !site || !member) return;
  test.setTimeout(240_000);
  const admin = await connect({ ...conn, name: 'AdminDev' }, new MemorySecretStore());
  const target = await resolveRunAsUser(admin.conn, { via: 'AdminDev', user: member, site });
  expect(target.site?.name).toBe(site);
  const b = await launchAsUser(admin, target, {
    userDataDir: await mkdtemp(join(tmpdir(), 'saral-site-')),
    headless: process.env['SARAL_E2E_HEADED'] !== '1',
  });
  try {
    expect(new URL(b.page.url()).pathname).toMatch(/\/s\//);
  } finally {
    await b.context.close();
  }
});
