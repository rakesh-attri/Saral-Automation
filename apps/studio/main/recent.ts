import { readFile, writeFile } from 'node:fs/promises';
import type { RecentStore } from './handlers';

export function fileRecentStore(file: string, max = 10): RecentStore {
  const list = async (): Promise<string[]> => {
    try {
      const data: unknown = JSON.parse(await readFile(file, 'utf8'));
      return Array.isArray(data) ? data.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      return [];
    }
  };
  return {
    list,
    add: async (root) => {
      const next = [root, ...(await list()).filter((r) => r !== root)].slice(0, max);
      await writeFile(file, JSON.stringify(next, null, 2), 'utf8');
    },
  };
}
