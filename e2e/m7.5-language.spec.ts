import { cp, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { flattenResults, type TestResult } from '@saral/engine';
import { MemorySecretStore, MetadataCache, cachePath, connect } from '@saral/metadata';
import { runTest } from '@saral/steps';
import { connectionFromEnv } from './env';

/**
 * F054: the Lead test recorded in English passes when the Dev org user's language is German.
 * The Metadata Cache was filled in English first; the run in German must re-read labels in the
 * user's language. The user's language is restored afterwards.
 */
const conn = connectionFromEnv();

test('the English Lead test passes with the org user in German', async () => {
  test.skip(typeof conn === 'string', typeof conn === 'string' ? conn : '');
  if (typeof conn === 'string') return;
  test.setTimeout(600_000);
  const secrets = new MemorySecretStore();
  const admin = { ...conn, name: 'AdminDev' };
  const { conn: api } = await connect(admin, secrets);
  const me = (await api.identity()).user_id;
  const user = (await api.sobject('User').retrieve(me)) as { LanguageLocaleKey: string };
  // 'de' here means an earlier run was interrupted before it restored the language: go back to
  // English then, or every later run (and spec) would keep the org user in German.
  const original = user.LanguageLocaleKey === 'de' ? 'en_US' : user.LanguageLocaleKey;
  const root = await mkdtemp(join(tmpdir(), 'saral-lang-'));
  await cp('fixtures/sample-project', root, { recursive: true });
  const test_ = join(root, 'tests/lead/CreateLead.test.yaml');
  const run = async (label: string): Promise<TestResult> => {
    const r = await runTest(test_, 'dev', {
      secrets,
      connections: { AdminDev: admin },
      headless: process.env['SARAL_E2E_HEADED'] !== '1',
      outDir: await mkdtemp(join(tmpdir(), `saral-lang-${label}-`)),
    });
    const failures = flattenResults(r.steps)
      .filter((s) => s.status === 'failed')
      .map((s) => `${label} ${s.id} ${s.label}: ${s.error?.message}`);
    expect(failures).toEqual([]);
    return r;
  };
  try {
    expect((await run('en')).status).toBe('passed'); // fills the Metadata Cache in English
    await api.sobject('User').update({ Id: me, LanguageLocaleKey: 'de' });
    const de = await run('de');
    expect(de.status).toBe('passed');
    // The cache now holds German labels (fetched again in the user's language).
    const cache = new MetadataCache(cachePath(root, (await api.identity()).organization_id));
    try {
      expect(cache.getMeta('language')).toBe('de');
      const company = cache.object('Lead')?.fields.find((f) => f.apiName === 'Company');
      expect(company?.label).toBe('Firma');
    } finally {
      cache.close();
    }
    const logs = flattenResults(de.steps).flatMap((s) => s.logs);
    await test.info().attach('de-logs.txt', { body: logs.join('\n'), contentType: 'text/plain' });
  } finally {
    await api.sobject('User').update({ Id: me, LanguageLocaleKey: original });
  }
});
