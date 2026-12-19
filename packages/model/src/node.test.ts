import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createProject, loadProject, renameRetrying, saveFile } from './node';

const SAMPLE = resolve(import.meta.dirname, '../../../fixtures/sample-project');
const temps: string[] = [];
async function tmp() {
  const d = await mkdtemp(join(tmpdir(), 'saral-'));
  temps.push(d);
  return d;
}
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

describe('project fs', () => {
  it('loads the sample project without errors', async () => {
    const p = await loadProject(SAMPLE);
    expect(p.errors.map(String)).toEqual([]);
    expect(p.project?.name).toBe('Sample Project');
    const lead = p.tests['tests/lead/CreateLead.test.yaml'];
    expect(lead?.steps).toHaveLength(12);
    expect(lead?.steps.map((s) => s.type)).toContain('sf.delete');
    expect(Object.keys(p.plans)).toEqual(['plans/regression.plan.yaml', 'plans/smoke.plan.yaml']);
  });

  it('round-trips every sample file through save/load', async () => {
    const src = await loadProject(SAMPLE);
    const dir = await tmp();
    await saveFile(dir, 'saral.project.yaml', 'project', src.project ?? { name: 'x', version: 1 });
    for (const [p, t] of Object.entries(src.tests)) await saveFile(dir, p, 'test', t);
    for (const [p, c] of Object.entries(src.connections)) await saveFile(dir, p, 'connection', c);
    const back = await loadProject(dir);
    expect(back.errors).toEqual([]);
    expect(back.tests).toEqual(src.tests);
    expect(back.connections).toEqual(src.connections);
  });

  it('creates a project skeleton and refuses to overwrite', async () => {
    const dir = await tmp();
    await createProject(dir, 'New One');
    const p = await loadProject(dir);
    expect(p.project?.name).toBe('New One');
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toContain('.saral/cache');
    expect(await readFile(join(dir, '.gitignore'), 'utf8')).toContain('.saral/drafts/');
    await expect(createProject(dir, 'again')).rejects.toThrow();
  });

  it('collects per-file errors with line numbers', async () => {
    const dir = await tmp();
    await createProject(dir, 'E');
    await mkdir(join(dir, 'tests'), { recursive: true });
    await writeFile(
      join(dir, 'tests/bad.test.yaml'),
      'id: t_1\nname: B\nsteps:\n  - id: s_1\n    type: nope\n',
    );
    const p = await loadProject(dir);
    expect(p.errors).toHaveLength(1);
    expect(p.errors[0]?.file).toBe('tests/bad.test.yaml');
    expect(p.errors[0]?.issues[0]?.line).toBe(5);
  });
});

describe('renameRetrying (M12a-5)', () => {
  it('renames, and fails at once on errors a retry cannot fix', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'saral-rename-'));
    await writeFile(join(dir, 'a.tmp'), 'x');
    await renameRetrying(join(dir, 'a.tmp'), join(dir, 'a.yaml'));
    expect(await readFile(join(dir, 'a.yaml'), 'utf8')).toBe('x');
    const t0 = Date.now();
    await expect(renameRetrying(join(dir, 'gone.tmp'), join(dir, 'b.yaml'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(Date.now() - t0).toBeLessThan(200);
    await rm(dir, { recursive: true, force: true });
  });
});
