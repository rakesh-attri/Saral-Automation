import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { simpleGit, type SimpleGit } from 'simple-git';
import { createGitService, statusLetter } from './git';

const temps: string[] = [];
afterEach(async () => {
  await Promise.all(temps.splice(0).map((d) => rm(d, { recursive: true, force: true })));
});

async function repo() {
  const dir = await mkdtemp(join(tmpdir(), 'saral-git-'));
  temps.push(dir);
  const g = simpleGit({ baseDir: dir });
  await g.init(['-b', 'main']);
  await g.addConfig('user.name', 'Saral Test');
  await g.addConfig('user.email', 'test@example.com');
  await g.raw(['config', 'commit.gpgsign', 'false']);
  await mkdir(join(dir, 'proj', 'tests'), { recursive: true });
  await writeFile(join(dir, 'proj', 'saral.project.yaml'), 'name: P\nversion: 1\n');
  await writeFile(join(dir, 'README.md'), 'outside the project\n');
  await g.add('.');
  await g.commit('first');
  return dir;
}

describe('git service (Git panel)', () => {
  it('maps porcelain codes to status letters', () => {
    expect(statusLetter('?', '?')).toBe('?');
    expect(statusLetter(' ', 'M')).toBe('M');
    expect(statusLetter('A', ' ')).toBe('A');
    expect(statusLetter(' ', 'D')).toBe('D');
    expect(statusLetter('R', ' ')).toBe('R');
    expect(statusLetter('U', 'U')).toBe('U');
  });

  it('status relative to the project, stage, unstage, commit, branches', async () => {
    const dir = await repo();
    const root = join(dir, 'proj');
    const git = createGitService();
    await writeFile(join(root, 'saral.project.yaml'), 'name: P2\nversion: 1\n');
    await writeFile(join(root, 'tests', 'New.test.yaml'), 'id: t\n');
    await writeFile(join(dir, 'README.md'), 'changed\n');
    let s = await git.status(root);
    expect(s.repo).toBe(true);
    expect(s.branch).toBe('main');
    // README.md is outside the project folder: not listed.
    expect(s.files.map((f) => [f.path, f.status, f.staged]).sort()).toEqual([
      ['saral.project.yaml', 'M', false],
      ['tests/New.test.yaml', '?', false],
    ]);
    s = await git.stage(root, ['tests/New.test.yaml']);
    expect(s.files.find((f) => f.path === 'tests/New.test.yaml')).toMatchObject({
      status: 'A',
      staged: true,
    });
    s = await git.unstage(root, ['tests/New.test.yaml']);
    expect(s.files.find((f) => f.path === 'tests/New.test.yaml')?.staged).toBe(false);
    await expect(git.stage(root, ['../README.md'])).rejects.toThrow(/Not a project path/);
    await git.stage(root, ['tests/New.test.yaml']);
    await expect(git.commit(root, '  ')).rejects.toThrow(/commit message/);
    s = await git.commit(root, 'Add a test');
    expect(s.files.map((f) => f.path)).toEqual(['saral.project.yaml']);

    s = await git.createBranch(root, 'feature/plan');
    expect(s.branch).toBe('feature/plan');
    await expect(git.createBranch(root, 'bad..name')).rejects.toThrow(/not valid/);
    expect((await git.branches(root)).all.sort()).toEqual(['feature/plan', 'main']);
    s = await git.checkout(root, 'main');
    expect(s.branch).toBe('main');
  }, 60_000);

  it('clones a repository (file URL) and refuses URLs with credentials', async () => {
    const dir = await repo();
    const parent = await mkdtemp(join(tmpdir(), 'saral-clone-'));
    temps.push(parent);
    const git = createGitService();
    const out = await git.clone(`file://${dir.replace(/\\/g, '/')}`, parent, 'copy');
    expect(out).toBe(join(parent, 'copy'));
    expect((await git.status(join(out, 'proj'))).repo).toBe(true);
    await expect(git.clone('https://user:pw@example.com/r.git', parent, 'x')).rejects.toThrow(
      /user name and password/,
    );
    await expect(git.clone('ftp://x', parent, '')).rejects.toThrow(/https, ssh or file/);
    await expect(git.clone(`file://${dir.replace(/\\/g, '/')}`, parent, 'copy')).rejects.toThrow(
      /already exists/,
    );
  }, 60_000);

  it('a folder outside any repository is not a repo', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'saral-norepo-'));
    temps.push(dir);
    const git = createGitService({
      // Only checkIsRepo is called for a folder that is not a repository.
      git: () => ({ checkIsRepo: async () => false }) as unknown as SimpleGit,
    });
    expect((await git.status(dir)).repo).toBe(false);
  });
});
