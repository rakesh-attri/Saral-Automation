import { loadProject } from '@saral/model/node';
import type { Connection } from '@saral/model';
import {
  objectsUsedBy,
  openMetadataService,
  type MetadataService,
  type OrgInfo,
  type SecretStore,
} from '@saral/metadata';
import type { MetadataProgressEvent, MetadataStatusDto, WarmUpProgressDto } from '../shared/ipc';

export interface MetadataDeps {
  secrets: SecretStore;
  /** Override for tests; defaults to connecting and opening `.saral/cache/<orgId>.db`. */
  open?: (
    c: Connection,
    secrets: SecretStore,
    projectRoot: string,
  ) => Promise<{ service: MetadataService; org: OrgInfo }>;
  /** Pushes warm-up progress to the renderer. */
  emit?: (e: MetadataProgressEvent) => void;
}

interface Entry {
  service: MetadataService;
  org: OrgInfo;
  warmUp: WarmUpProgressDto | null;
}

/** One cached metadata service per (project, connection); warm-up starts in the background on open. */
export function createMetadataManager(deps: MetadataDeps) {
  const open =
    deps.open ?? ((c, secrets, projectRoot) => openMetadataService(c, secrets, { projectRoot }));
  const entries = new Map<string, Promise<Entry>>();

  const startWarmUp = (root: string, conn: string, e: Entry, objects: string[]) => {
    void e.service.warmUp(objects, {
      onProgress: (p) => {
        e.warmUp = p;
        deps.emit?.({ root, conn, progress: p });
      },
    });
  };

  const get = (root: string, conn: string): Promise<Entry> => {
    const key = `${root}::${conn}`;
    let p = entries.get(key);
    if (!p) {
      p = (async () => {
        const project = await loadProject(root);
        const byName = (n: string) => Object.values(project.connections).find((x) => x.name === n);
        let c = byName(conn);
        if (!c) throw new Error(`Connection "${conn}" not found`);
        // Same org: a Run as user connection reads metadata through its admin connection.
        if (c.auth === 'runAs') {
          const via = byName(c.runAs.via);
          if (!via) throw new Error(`Connection "${c.runAs.via}" (admin of "${conn}") not found`);
          c = via;
        }
        const { service, org } = await open(c, deps.secrets, root);
        const e: Entry = { service, org, warmUp: null };
        startWarmUp(root, conn, e, objectsUsedBy(Object.values(project.tests)));
        return e;
      })();
      p.catch(() => entries.delete(key));
      entries.set(key, p);
    }
    return p;
  };

  return {
    service: async (root: string, conn: string) => (await get(root, conn)).service,
    async status(root: string, conn: string): Promise<MetadataStatusDto> {
      const e = await get(root, conn);
      return {
        orgId: e.org.orgId,
        orgName: e.org.orgName,
        cachedObjects: e.service.cache.cachedObjectNames().length,
        lastSync: e.service.cache.getMeta('lastSync'),
        warmUp: e.warmUp,
      };
    },
    /** Warm-up again after a reload, so project objects are fresh. */
    async rewarm(root: string, conn: string): Promise<void> {
      const e = await get(root, conn);
      const project = await loadProject(root);
      startWarmUp(root, conn, e, objectsUsedBy(Object.values(project.tests)));
    },
    /** Reads these objects now (Setup guide's Sync Metadata), progress pushed as it goes. */
    async warm(root: string, conn: string, objects: string[]): Promise<WarmUpProgressDto> {
      const e = await get(root, conn);
      const done = await e.service.warmUp(objects, {
        onProgress: (p) => {
          e.warmUp = p;
          deps.emit?.({ root, conn, progress: p });
        },
      });
      e.warmUp = done;
      return done;
    },
    closeAll(): void {
      for (const p of entries.values())
        void p.then((e) => e.service.cache.close()).catch(() => undefined);
      entries.clear();
    },
  };
}
