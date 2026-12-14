import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = join(__dirname, '..', '..', '..', 'templates', 'ci');

describe('CI templates (M11)', () => {
  it('each runs a plan headless with an env connection and keeps HTML + JUnit', async () => {
    const files = (await readdir(dir)).filter((f) => f !== 'README.md');
    expect(files.sort()).toEqual([
      'Jenkinsfile',
      'azure-pipelines.yml',
      'bitbucket-pipelines.yml',
      'circleci-config.yml',
      'github-actions.yml',
      'gitlab-ci.yml',
    ]);
    for (const f of files) {
      const text = await readFile(join(dir, f), 'utf8');
      expect(text, f).toMatch(/run --plan/);
      expect(text, f).toMatch(/--headless/);
      expect(text, f).toMatch(/--connection-env/);
      expect(text, f).toMatch(/--report html,junit/);
      expect(text, f).toMatch(/SARAL_SF_CLIENT_ID/);
      expect(text, f).not.toMatch(/BEGIN (RSA )?PRIVATE KEY/);
    }
  });
});
