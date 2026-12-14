import { stat } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { simpleGit, type SimpleGit } from 'simple-git';
import type { GitBranchesDto, GitFileStatus, GitStatusDto } from '../shared/ipc';

/**
 * Git panel: git runs in the main process through simple-git with the user's own git setup.
 * Credentials never cross the bridge; push / pull / clone use the git credential helper.
 */
export interface GitDeps {
  /** simple-git for a folder (a fake in tests). */
  git?: (dir: string) => SimpleGit;
}

/** One status letter per file: M modified, A added, D deleted, ? untracked, R renamed, U conflict. */
export function statusLetter(index: string, workingDir: string): GitFileStatus['status'] {
  const x = `${index}${workingDir}`;
  if (x.includes('U')) return 'U';
  if (x === '??') return '?';
  if (x.includes('D')) return 'D';
  if (index === 'A') return 'A';
  if (index === 'R') return 'R';
  return 'M';
}

const relPaths = (paths: string[]) => {
  for (const p of paths)
    if (!p || isAbsolute(p) || p.split(/[\\/]/).includes('..'))
      throw new Error(`Not a project path: ${p}`);
  return paths;
};

export function createGitService(deps: GitDeps = {}) {
  const git = deps.git ?? ((dir: string) => simpleGit({ baseDir: dir }));

  async function status(root: string): Promise<GitStatusDto> {
    const g = git(root);
    if (!(await g.checkIsRepo().catch(() => false)))
      return { repo: false, branch: null, ahead: 0, behind: 0, tracking: null, files: [] };
    const s = await g.status();
    // Status paths are relative to the repository; the project may be a folder inside it.
    const prefix = (await g.revparse(['--show-prefix']).catch(() => '')).trim();
    return {
      repo: true,
      branch: s.current,
      tracking: s.tracking,
      ahead: s.ahead,
      behind: s.behind,
      files: s.files.flatMap((f) => {
        const p = f.path.replace(/\\/g, '/');
        if (prefix && !p.startsWith(prefix)) return [];
        return [
          {
            path: p.slice(prefix.length),
            status: statusLetter(f.index, f.working_dir),
            staged: f.index !== ' ' && f.index !== '?',
          },
        ];
      }),
    };
  }

  return {
    status,
    async clone(url: string, parent: string, folder: string): Promise<string> {
      const u = url.trim();
      if (!/^(https?:\/\/|ssh:\/\/|git@|file:\/\/)/.test(u))
        throw new Error('Enter an https, ssh or file repository URL');
      if (/^https?:\/\/[^/]*@/.test(u))
        throw new Error('Leave the user name and password out of the URL: git asks for them');
      const name = folder.trim() || (u.split(/[/:]/).pop() ?? '').replace(/\.git$/, '');
      if (!/^[\w][\w .-]*$/.test(name)) throw new Error(`Folder name "${name}" is not valid`);
      const dir = join(parent, name);
      if (
        await stat(dir).then(
          () => true,
          () => false,
        )
      )
        throw new Error(`${dir} already exists`);
      await git(parent).clone(u, dir);
      return resolve(dir);
    },
    async stage(root: string, paths: string[]): Promise<GitStatusDto> {
      await git(root).add(relPaths(paths));
      return status(root);
    },
    async unstage(root: string, paths: string[]): Promise<GitStatusDto> {
      await git(root).reset(['-q', 'HEAD', '--', ...relPaths(paths)]);
      return status(root);
    },
    async commit(root: string, message: string): Promise<GitStatusDto> {
      if (!message.trim()) throw new Error('Enter a commit message');
      await git(root).commit(message.trim());
      return status(root);
    },
    async push(root: string): Promise<GitStatusDto> {
      const g = git(root);
      const s = await g.status();
      if (s.tracking) await g.push();
      else if (s.current) await g.push(['-u', 'origin', s.current]);
      return status(root);
    },
    async pull(root: string): Promise<GitStatusDto> {
      await git(root).pull();
      return status(root);
    },
    async branches(root: string): Promise<GitBranchesDto> {
      const b = await git(root).branchLocal();
      return { current: b.current, all: b.all };
    },
    async checkout(root: string, branch: string): Promise<GitStatusDto> {
      await git(root).checkout(branch);
      return status(root);
    },
    async createBranch(root: string, branch: string): Promise<GitStatusDto> {
      const b = branch.trim();
      if (!/^[\w][\w./-]*$/.test(b) || b.includes('..'))
        throw new Error(`Branch name "${branch}" is not valid`);
      await git(root).checkoutLocalBranch(b);
      return status(root);
    },
  };
}

export type GitService = ReturnType<typeof createGitService>;
