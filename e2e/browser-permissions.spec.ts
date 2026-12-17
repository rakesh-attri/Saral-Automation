import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { MemorySecretStore, connect } from '@saral/metadata';
import { launchLoggedIn } from '@saral/engine';
import { connectionFromEnv } from './env';

/**
 * Browser permissions: Lightning asks to show notifications on load. With the defaults the browser
 * answers "denied" itself, so no prompt appears. A native prompt is not in the page, so the proof is
 * that a fresh request resolves at once instead of waiting for someone to click Allow or Block.
 */
const conn = connectionFromEnv();

test('opens Salesforce with no notification prompt', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;

  const { session } = await connect(conn, new MemorySecretStore(), { projectRoot: process.cwd() });
  const profile = await mkdtemp(join(tmpdir(), 'saral-e2e-perm-'));
  const headed = process.env['SARAL_E2E_HEADED'] === '1';
  const browser = await launchLoggedIn(session, { userDataDir: profile, headless: !headed });
  try {
    const { page } = browser;
    await expect(page).toHaveURL(/\/lightning\/page\/home/);
    const state = await page.evaluate(async () => {
      const query = await navigator.permissions
        .query({ name: 'notifications' as PermissionName })
        .then((s) => s.state);
      if (typeof Notification === 'undefined')
        return { permission: 'unavailable', request: 'unavailable', query };
      const request = await Promise.race([
        Notification.requestPermission(),
        new Promise<string>((r) => setTimeout(() => r('pending'), 3000)),
      ]);
      return { permission: Notification.permission, request, query };
    });
    if (state.permission !== 'unavailable') {
      expect(state.permission).toBe('denied');
      // 'pending' would mean the browser is showing its prompt.
      expect(state.request).toBe('denied');
    }
    // Headless bundled Chromium (the headless shell) does not read profile settings; a headed
    // browser does, and reports the block to the page.
    if (headed) expect(state.query).toBe('denied');
  } finally {
    await browser.context.close();
    await rm(profile, { recursive: true, force: true });
  }
});
