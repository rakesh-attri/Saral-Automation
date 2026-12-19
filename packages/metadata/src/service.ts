import {
  MASTER_RECORD_TYPE_ID,
  isContainer,
  type ActionMeta,
  type ComponentKind,
  type ComponentMeta,
  type FieldMeta,
  type LayoutMeta,
  type LayoutMode,
  type LightningPageMeta,
  type ObjectMeta,
  type ObjectSummary,
  type PageAssignment,
  type PicklistMeta,
  type RelatedListMeta,
  type ReloadMode,
  type Step,
  type TestCase,
} from '@saral/model';
import type { SfApi } from './api';
import type { MetadataCache, SearchHit } from './cache';
import {
  fetchActions,
  fetchChangedSince,
  fetchCompactLayout,
  fetchComponents,
  fetchGlobalDescribe,
  fetchLayout,
  fetchObjectInfo,
  fetchPicklists,
  fetchRelatedLists,
} from './fetchers';
import { fetchLightningPage, fetchPageAssignments } from './lightningPage';

export interface WarmUpProgress {
  done: number;
  total: number;
  current: string | null;
  errors: { object: string; message: string }[];
}

export interface WarmUpOptions {
  onProgress?: (p: WarmUpProgress) => void;
  signal?: AbortSignal;
  concurrency?: number;
}

export interface ReloadResult {
  mode: ReloadMode;
  /** Objects whose cached metadata was dropped (refetched lazily or by warm-up). */
  invalidated: string[];
  components: ComponentKind[];
}

/**
 * Lazily loads org metadata through the cache. `getApi` is called on first network use and again
 * after `reload('reconnect')`, so a stale session can be replaced without touching cached data.
 */
export class MetadataService {
  private api: Promise<SfApi> | null = null;
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(
    readonly cache: MetadataCache,
    private readonly getApi: () => Promise<SfApi>,
  ) {}

  private conn(): Promise<SfApi> {
    this.api ??= this.getApi().catch((e: unknown) => {
      this.api = null;
      throw e;
    });
    return this.api;
  }

  /** De-duplicates concurrent loads of the same key. */
  private once<T>(key: string, load: () => Promise<T>): Promise<T> {
    const existing = this.inflight.get(key) as Promise<T> | undefined;
    if (existing) return existing;
    const p = load().finally(() => this.inflight.delete(key));
    this.inflight.set(key, p);
    return p;
  }

  async listObjects(): Promise<ObjectSummary[]> {
    if (!this.cache.hasObjectList())
      await this.once('global', async () =>
        this.cache.putObjectList(await fetchGlobalDescribe(await this.conn())),
      );
    return this.cache.objectList();
  }

  async getObject(apiName: string): Promise<ObjectMeta> {
    const hit = this.cache.object(apiName);
    if (hit) return hit;
    return this.once(`obj:${apiName.toLowerCase()}`, async () => {
      const o = await fetchObjectInfo(await this.conn(), apiName);
      this.cache.putObject(o);
      return o;
    });
  }

  async field(object: string, field: string): Promise<FieldMeta | null> {
    const o = await this.getObject(object);
    return o.fields.find((f) => f.apiName.toLowerCase() === field.toLowerCase()) ?? null;
  }

  private async rt(object: string, recordTypeId?: string | null): Promise<[string, string]> {
    const o = await this.getObject(object);
    return [o.apiName, recordTypeId ?? o.defaultRecordTypeId ?? MASTER_RECORD_TYPE_ID];
  }

  async picklists(object: string, recordTypeId?: string | null): Promise<PicklistMeta[]> {
    const [obj, rt] = await this.rt(object, recordTypeId);
    const hit = this.cache.picklists(obj, rt);
    if (hit) return hit;
    return this.once(`pl:${obj}:${rt}`, async () => {
      const list = await fetchPicklists(await this.conn(), obj, rt);
      this.cache.putPicklists(obj, rt, list);
      return list;
    });
  }

  async picklist(
    object: string,
    field: string,
    recordTypeId?: string | null,
  ): Promise<PicklistMeta | null> {
    const all = await this.picklists(object, recordTypeId);
    return all.find((p) => p.field.toLowerCase() === field.toLowerCase()) ?? null;
  }

  async layout(
    object: string,
    mode: LayoutMode,
    recordTypeId?: string | null,
  ): Promise<LayoutMeta> {
    const [obj, rt] = await this.rt(object, recordTypeId);
    const hit = this.cache.layout(obj, mode, rt);
    if (hit) return hit;
    return this.once(`ly:${obj}:${rt}:${mode}`, async () => {
      const l = await fetchLayout(await this.conn(), obj, mode, rt);
      this.cache.putLayout(l);
      return l;
    });
  }

  /** The compact layout: record header title and highlights panel fields (M12a-5). */
  async compactLayout(object: string, recordTypeId?: string | null): Promise<LayoutMeta> {
    const [obj, rt] = await this.rt(object, recordTypeId);
    const hit = this.cache.compactLayout(obj, rt);
    if (hit) return hit;
    return this.once(`cl:${obj}:${rt}`, async () => {
      const l = await fetchCompactLayout(await this.conn(), obj, rt);
      this.cache.putCompactLayout(l);
      return l;
    });
  }

  /** The record page's related lists: relationship name and label (M12a-5). */
  async relatedLists(object: string): Promise<RelatedListMeta[]> {
    const [obj, rt] = await this.rt(object);
    const hit = this.cache.relatedLists(obj);
    if (hit) return hit;
    return this.once(`rl:${obj}`, async () => {
      const list = await fetchRelatedLists(await this.conn(), obj, rt);
      this.cache.putRelatedLists(obj, list);
      return list;
    });
  }

  async actions(object: string): Promise<ActionMeta[]> {
    const [obj, rt] = await this.rt(object);
    const hit = this.cache.actions(obj);
    if (hit) return hit;
    return this.once(`ac:${obj}`, async () => {
      const list = await fetchActions(await this.conn(), obj, rt);
      this.cache.putActions(obj, list);
      return list;
    });
  }

  async components(kind: ComponentKind): Promise<ComponentMeta[]> {
    const hit = this.cache.components(kind);
    if (hit) return hit;
    return this.once(`cm:${kind}`, async () => {
      const list = await fetchComponents(await this.conn(), kind);
      this.cache.putComponents(kind, list);
      return list;
    });
  }

  /** A Lightning record page's field sections (Tooling `FlexiPage.Metadata`). */
  async lightningPage(name: string): Promise<LightningPageMeta> {
    const hit = this.cache.lightningPage(name);
    if (hit) return hit;
    return this.once(`lp:${name.toLowerCase()}`, async () => {
      const p = await fetchLightningPage(await this.conn(), name);
      this.cache.putLightningPage(p);
      return p;
    });
  }

  /** A Lightning app's record page assignments (Tooling `CustomApplication.Metadata`). */
  async pageAssignments(app: string): Promise<PageAssignment[]> {
    const hit = this.cache.pageAssignments(app);
    if (hit) return hit;
    return this.once(`pa:${app.toLowerCase()}`, async () => {
      const list = await fetchPageAssignments(await this.conn(), app);
      this.cache.putPageAssignments(app, list);
      return list;
    });
  }

  /** Developer name of the Lightning app the user is in (UI API; not cached: it follows the user). */
  async selectedApp(): Promise<string | null> {
    const api = await this.conn();
    const r = await api
      .get<{ developerName?: string }>('/ui-api/apps/selected?formFactor=Large')
      .catch(() => null);
    return r?.developerName ?? null;
  }

  search(q: string): SearchHit[] {
    return q.trim() ? this.cache.search(q.trim()) : [];
  }

  /**
   * Field search for the Metadata Explorer. The cache only knows fields of objects opened before, so
   * a query that starts with an object's label or API name ("Lead Status", "Lead.Status") loads
   * that object first and searches its fields for the rest. Otherwise: the cached field matches.
   */
  async searchFields(q: string): Promise<SearchHit[]> {
    const words = q
      .trim()
      .split(/[\s.]+/)
      .filter(Boolean);
    if (words.length === 0) return [];
    const objects = await this.listObjects().catch(() => [] as ObjectSummary[]);
    for (let k = words.length; k >= 1; k--) {
      const head = words.slice(0, k).join(' ').toLowerCase();
      const o = objects.find(
        (x) => x.apiName.toLowerCase() === head || x.label.toLowerCase() === head,
      );
      if (!o) continue;
      const rest = words.slice(k).join(' ').toLowerCase();
      const meta = await this.getObject(o.apiName);
      return meta.fields
        .filter(
          (f) =>
            !rest || f.label.toLowerCase().includes(rest) || f.apiName.toLowerCase().includes(rest),
        )
        .map((f): SearchHit => ({
          kind: 'field',
          object: meta.apiName,
          field: f.apiName,
          label: f.label,
          dataType: f.dataType,
        }));
    }
    return this.search(q).filter((h) => h.kind === 'field');
  }

  /** Loads object info + default-record-type picklists for each object, a few at a time. */
  async warmUp(objects: string[], opts: WarmUpOptions = {}): Promise<WarmUpProgress> {
    const queue = [...new Set(objects)];
    const progress: WarmUpProgress = { done: 0, total: queue.length, current: null, errors: [] };
    opts.onProgress?.({ ...progress });
    const worker = async () => {
      for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
        if (opts.signal?.aborted) return;
        progress.current = next;
        try {
          await this.getObject(next);
          await this.picklists(next);
        } catch (e) {
          progress.errors.push({
            object: next,
            message: e instanceof Error ? e.message : String(e),
          });
        }
        progress.done++;
        opts.onProgress?.({ ...progress, errors: [...progress.errors] });
      }
    };
    await Promise.all(Array.from({ length: opts.concurrency ?? 3 }, worker));
    progress.current = null;
    return progress;
  }

  /**
   * Sync always drops the app list (apps carry no LastModifiedDate); fetch it again right away so
   * the New Test dialog reads it from the cache. A failure here leaves it to the next read.
   */
  private async refetchApps(): Promise<void> {
    await this.components('app').catch(() => undefined);
  }

  async reload(mode: ReloadMode): Promise<ReloadResult> {
    this.api = null; // every mode starts with a fresh session
    const startedAt = new Date().toISOString();
    if (mode === 'reconnect') {
      await this.conn();
      return { mode, invalidated: [], components: [] };
    }
    if (mode === 'all') {
      const invalidated = this.cache.cachedObjectNames();
      this.cache.clear();
      await this.listObjects();
      await this.refetchApps();
      this.cache.setMeta('lastSync', startedAt);
      return { mode, invalidated, components: ['app', 'flexipage', 'lwc', 'aura', 'vf'] };
    }
    const api = await this.conn();
    const since = this.cache.getMeta('lastSync') ?? this.cache.getMeta('objectsFetchedAt');
    const cached = this.cache.cachedObjectNames();
    const invalidated = new Set<string>();
    const byTooling = new Set<string>();
    const components = new Set<ComponentKind>(['app']); // apps carry no LastModifiedDate
    if (since) {
      const changed = await fetchChangedSince(api, since.replace(/\.\d+Z$/, 'Z'));
      const lower = new Set([...changed.objects].map((o) => o.toLowerCase()));
      for (const o of cached) if (lower.has(o.toLowerCase())) byTooling.add(o);
      for (const k of changed.components) components.add(k);
    } else {
      cached.forEach((o) => byTooling.add(o));
    }
    byTooling.forEach((o) => invalidated.add(o));
    // Standard objects can also change in ways Tooling doesn't date (e.g. standard picklist values):
    // compare the UI API eTag of every cached object that isn't already invalidated.
    for (const o of cached) {
      if (invalidated.has(o)) continue;
      const fresh = await fetchObjectInfo(api, o);
      if (fresh.eTag !== this.cache.objectETag(o)) {
        this.cache.putObject(fresh);
        this.cache.invalidateDependents(o);
        invalidated.add(o);
      }
    }
    for (const o of byTooling) this.cache.invalidateObject(o);
    for (const k of components) this.cache.invalidateComponents(k);
    await this.refetchApps();
    this.cache.setMeta('lastSync', startedAt);
    return { mode, invalidated: [...invalidated].sort(), components: [...components] };
  }
}

/** Object API names referenced by test steps (page contexts and targets) — the warm-up set. */
export function objectsUsedBy(tests: Iterable<TestCase>): string[] {
  const out = new Set<string>();
  const visit = (steps: Step[]) => {
    for (const s of steps) {
      if (s.type === 'ui.pageContext' && s.page.object) out.add(s.page.object);
      if (s.type === 'ui.action' && 'object' in s.target && s.target.object)
        out.add(s.target.object);
      if (isContainer(s)) visit(s.steps);
    }
  };
  for (const t of tests) visit(t.steps);
  return [...out].sort();
}
