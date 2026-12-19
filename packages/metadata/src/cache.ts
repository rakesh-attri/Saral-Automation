import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import {
  ActionMetaSchema,
  ComponentMetaSchema,
  LayoutMetaSchema,
  LightningPageMetaSchema,
  ObjectMetaSchema,
  PageAssignmentSchema,
  ObjectSummarySchema,
  PicklistMetaSchema,
  RelatedListMetaSchema,
  type ActionMeta,
  type ComponentKind,
  type ComponentMeta,
  type LayoutMeta,
  type LayoutMode,
  type LightningPageMeta,
  type ObjectMeta,
  type ObjectSummary,
  type RelatedListMeta,
  type PageAssignment,
  type PicklistMeta,
} from '@saral/model';
import type { z } from 'zod';

// 2: labels are stored decoded (the UI API sends them HTML-escaped).
// 3: fields carry `compoundFieldName` (Check Page Layout on Lightning record pages).
// 4: actions include record-page quick actions; compact layouts and related lists (M12a-5).
const SCHEMA_VERSION = '4';
/** `layouts.mode` key of a compact layout (its `LayoutMeta.mode` is View). */
const COMPACT = 'Compact';

const DDL = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS objects (
  api_name TEXT PRIMARY KEY COLLATE NOCASE, label TEXT NOT NULL, custom INTEGER NOT NULL,
  json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS object_info (
  api_name TEXT PRIMARY KEY COLLATE NOCASE, etag TEXT, fetched_at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS fields (
  object TEXT NOT NULL COLLATE NOCASE, api_name TEXT NOT NULL COLLATE NOCASE, label TEXT NOT NULL,
  data_type TEXT NOT NULL, PRIMARY KEY (object, api_name));
CREATE TABLE IF NOT EXISTS record_types (
  object TEXT NOT NULL COLLATE NOCASE, id TEXT NOT NULL, name TEXT NOT NULL, PRIMARY KEY (object, id));
CREATE TABLE IF NOT EXISTS picklists (
  object TEXT NOT NULL COLLATE NOCASE, record_type_id TEXT NOT NULL, field TEXT NOT NULL COLLATE NOCASE,
  fetched_at TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (object, record_type_id, field));
CREATE TABLE IF NOT EXISTS picklist_sets (
  object TEXT NOT NULL COLLATE NOCASE, record_type_id TEXT NOT NULL, PRIMARY KEY (object, record_type_id));
CREATE TABLE IF NOT EXISTS layouts (
  object TEXT NOT NULL COLLATE NOCASE, record_type_id TEXT NOT NULL, mode TEXT NOT NULL,
  fetched_at TEXT NOT NULL, json TEXT NOT NULL, PRIMARY KEY (object, record_type_id, mode));
CREATE TABLE IF NOT EXISTS actions (
  object TEXT PRIMARY KEY COLLATE NOCASE, fetched_at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS related_lists (
  object TEXT PRIMARY KEY COLLATE NOCASE, fetched_at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS components (
  kind TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, label TEXT NOT NULL,
  last_modified TEXT, json TEXT NOT NULL, PRIMARY KEY (kind, id));
CREATE TABLE IF NOT EXISTS component_sets (kind TEXT PRIMARY KEY, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS lightning_pages (
  name TEXT PRIMARY KEY COLLATE NOCASE, fetched_at TEXT NOT NULL, json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS page_assignments (
  app TEXT PRIMARY KEY COLLATE NOCASE, fetched_at TEXT NOT NULL, json TEXT NOT NULL);
`;

export interface CacheOptions {
  /** Path to a `better_sqlite3.node` built for the host runtime (Studio passes the Electron build). */
  nativeBinding?: string;
}

/** Metadata Cache file of an org: `.saral/cache/<orgId>.db`, or under `SARAL_CACHE_DIR` (CI). */
export const cachePath = (projectRoot: string, orgId: string) =>
  join(process.env['SARAL_CACHE_DIR'] || join(projectRoot, '.saral', 'cache'), `${orgId}.db`);

const now = () => new Date().toISOString();
const parse = <T>(schema: z.ZodType<T>, json: string): T => schema.parse(JSON.parse(json));

/** Per-org SQLite metadata cache. Every read and write is validated with the model's zod schemas. */
export class MetadataCache {
  private readonly db: Database.Database;

  constructor(file: string, opts: CacheOptions = {}) {
    if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
    this.db = new Database(file, opts.nativeBinding ? { nativeBinding: opts.nativeBinding } : {});
    this.db.pragma('journal_mode = WAL');
    this.db.exec(DDL);
    if (this.getMeta('schemaVersion') !== SCHEMA_VERSION) {
      this.clear();
      this.setMeta('schemaVersion', SCHEMA_VERSION);
    }
  }

  close(): void {
    this.db.close();
  }

  getMeta(key: string): string | null {
    const r = this.db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as
      { value: string } | undefined;
    return r?.value ?? null;
  }
  setMeta(key: string, value: string): void {
    this.db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(key, value);
  }

  // ---- objects (global describe) ----
  hasObjectList(): boolean {
    return this.getMeta('objectsFetchedAt') !== null;
  }
  putObjectList(list: ObjectSummary[]): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM objects').run();
      const ins = this.db.prepare(
        'INSERT INTO objects (api_name, label, custom, json) VALUES (?, ?, ?, ?)',
      );
      for (const o of list)
        ins.run(o.apiName, o.label, o.custom ? 1 : 0, JSON.stringify(ObjectSummarySchema.parse(o)));
      this.setMeta('objectsFetchedAt', now());
    })();
  }
  objectList(): ObjectSummary[] {
    return (
      this.db.prepare('SELECT json FROM objects ORDER BY label').all() as { json: string }[]
    ).map((r) => parse(ObjectSummarySchema, r.json));
  }

  // ---- object info (fields, record types) ----
  putObject(o: ObjectMeta): void {
    const valid = ObjectMetaSchema.parse(o);
    this.db.transaction(() => {
      this.db
        .prepare(
          'INSERT OR REPLACE INTO object_info (api_name, etag, fetched_at, json) VALUES (?, ?, ?, ?)',
        )
        .run(valid.apiName, valid.eTag, now(), JSON.stringify(valid));
      this.db.prepare('DELETE FROM fields WHERE object = ?').run(valid.apiName);
      this.db.prepare('DELETE FROM record_types WHERE object = ?').run(valid.apiName);
      const f = this.db.prepare(
        'INSERT INTO fields (object, api_name, label, data_type) VALUES (?, ?, ?, ?)',
      );
      for (const x of valid.fields) f.run(valid.apiName, x.apiName, x.label, x.dataType);
      const r = this.db.prepare('INSERT INTO record_types (object, id, name) VALUES (?, ?, ?)');
      for (const x of valid.recordTypes) r.run(valid.apiName, x.id, x.name);
    })();
  }
  object(apiName: string): ObjectMeta | null {
    const r = this.db.prepare('SELECT json FROM object_info WHERE api_name = ?').get(apiName) as
      { json: string } | undefined;
    return r ? parse(ObjectMetaSchema, r.json) : null;
  }
  cachedObjectNames(): string[] {
    return (
      this.db.prepare('SELECT api_name FROM object_info').all() as { api_name: string }[]
    ).map((r) => r.api_name);
  }
  objectETag(apiName: string): string | null {
    const r = this.db.prepare('SELECT etag FROM object_info WHERE api_name = ?').get(apiName) as
      { etag: string | null } | undefined;
    return r?.etag ?? null;
  }

  // ---- picklists ----
  putPicklists(object: string, recordTypeId: string, list: PicklistMeta[]): void {
    this.db.transaction(() => {
      this.db
        .prepare('DELETE FROM picklists WHERE object = ? AND record_type_id = ?')
        .run(object, recordTypeId);
      const ins = this.db.prepare(
        'INSERT INTO picklists (object, record_type_id, field, fetched_at, json) VALUES (?, ?, ?, ?, ?)',
      );
      for (const p of list)
        ins.run(object, recordTypeId, p.field, now(), JSON.stringify(PicklistMetaSchema.parse(p)));
      this.db
        .prepare('INSERT OR REPLACE INTO picklist_sets (object, record_type_id) VALUES (?, ?)')
        .run(object, recordTypeId);
    })();
  }
  picklists(object: string, recordTypeId: string): PicklistMeta[] | null {
    const set = this.db
      .prepare('SELECT 1 FROM picklist_sets WHERE object = ? AND record_type_id = ?')
      .get(object, recordTypeId);
    if (!set) return null;
    return (
      this.db
        .prepare(
          'SELECT json FROM picklists WHERE object = ? AND record_type_id = ? ORDER BY field',
        )
        .all(object, recordTypeId) as { json: string }[]
    ).map((r) => parse(PicklistMetaSchema, r.json));
  }

  // ---- layouts ----
  putLayout(l: LayoutMeta): void {
    const valid = LayoutMetaSchema.parse(l);
    this.db
      .prepare(
        'INSERT OR REPLACE INTO layouts (object, record_type_id, mode, fetched_at, json) VALUES (?, ?, ?, ?, ?)',
      )
      .run(valid.object, valid.recordTypeId, valid.mode, now(), JSON.stringify(valid));
  }
  layout(object: string, mode: LayoutMode, recordTypeId: string): LayoutMeta | null {
    const r = this.db
      .prepare('SELECT json FROM layouts WHERE object = ? AND record_type_id = ? AND mode = ?')
      .get(object, recordTypeId, mode) as { json: string } | undefined;
    return r ? parse(LayoutMetaSchema, r.json) : null;
  }

  // ---- compact layouts (record header and highlights panel) ----
  putCompactLayout(l: LayoutMeta): void {
    const valid = LayoutMetaSchema.parse(l);
    this.db
      .prepare(
        'INSERT OR REPLACE INTO layouts (object, record_type_id, mode, fetched_at, json) VALUES (?, ?, ?, ?, ?)',
      )
      .run(valid.object, valid.recordTypeId, COMPACT, now(), JSON.stringify(valid));
  }
  compactLayout(object: string, recordTypeId: string): LayoutMeta | null {
    const r = this.db
      .prepare('SELECT json FROM layouts WHERE object = ? AND record_type_id = ? AND mode = ?')
      .get(object, recordTypeId, COMPACT) as { json: string } | undefined;
    return r ? parse(LayoutMetaSchema, r.json) : null;
  }

  // ---- related lists ----
  putRelatedLists(object: string, list: RelatedListMeta[]): void {
    this.db
      .prepare('INSERT OR REPLACE INTO related_lists (object, fetched_at, json) VALUES (?, ?, ?)')
      .run(object, now(), JSON.stringify(list.map((r) => RelatedListMetaSchema.parse(r))));
  }
  relatedLists(object: string): RelatedListMeta[] | null {
    const r = this.db.prepare('SELECT json FROM related_lists WHERE object = ?').get(object) as
      { json: string } | undefined;
    return r ? (JSON.parse(r.json) as unknown[]).map((x) => RelatedListMetaSchema.parse(x)) : null;
  }

  // ---- actions ----
  putActions(object: string, list: ActionMeta[]): void {
    this.db
      .prepare('INSERT OR REPLACE INTO actions (object, fetched_at, json) VALUES (?, ?, ?)')
      .run(object, now(), JSON.stringify(list.map((a) => ActionMetaSchema.parse(a))));
  }
  actions(object: string): ActionMeta[] | null {
    const r = this.db.prepare('SELECT json FROM actions WHERE object = ?').get(object) as
      { json: string } | undefined;
    return r ? (JSON.parse(r.json) as unknown[]).map((a) => ActionMetaSchema.parse(a)) : null;
  }

  // ---- apps, flexipages, lwc, aura, vf ----
  putComponents(kind: ComponentKind, list: ComponentMeta[]): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM components WHERE kind = ?').run(kind);
      const ins = this.db.prepare(
        'INSERT OR REPLACE INTO components (kind, id, name, label, last_modified, json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const c of list) {
        const v = ComponentMetaSchema.parse(c);
        ins.run(kind, v.id, v.name, v.label, v.lastModified, JSON.stringify(v));
      }
      this.db
        .prepare('INSERT OR REPLACE INTO component_sets (kind, fetched_at) VALUES (?, ?)')
        .run(kind, now());
    })();
  }
  components(kind: ComponentKind): ComponentMeta[] | null {
    if (!this.db.prepare('SELECT 1 FROM component_sets WHERE kind = ?').get(kind)) return null;
    return (
      this.db.prepare('SELECT json FROM components WHERE kind = ? ORDER BY label').all(kind) as {
        json: string;
      }[]
    ).map((r) => parse(ComponentMetaSchema, r.json));
  }

  // ---- Lightning record pages and app page assignments ----
  putLightningPage(page: LightningPageMeta): void {
    const v = LightningPageMetaSchema.parse(page);
    this.db
      .prepare('INSERT OR REPLACE INTO lightning_pages (name, fetched_at, json) VALUES (?, ?, ?)')
      .run(v.name, now(), JSON.stringify(v));
  }
  lightningPage(name: string): LightningPageMeta | null {
    const r = this.db.prepare('SELECT json FROM lightning_pages WHERE name = ?').get(name) as
      { json: string } | undefined;
    return r ? parse(LightningPageMetaSchema, r.json) : null;
  }
  putPageAssignments(app: string, list: PageAssignment[]): void {
    const v = list.map((a) => PageAssignmentSchema.parse(a));
    this.db
      .prepare('INSERT OR REPLACE INTO page_assignments (app, fetched_at, json) VALUES (?, ?, ?)')
      .run(app, now(), JSON.stringify(v));
  }
  pageAssignments(app: string): PageAssignment[] | null {
    const r = this.db.prepare('SELECT json FROM page_assignments WHERE app = ?').get(app) as
      { json: string } | undefined;
    return r ? (JSON.parse(r.json) as unknown[]).map((a) => PageAssignmentSchema.parse(a)) : null;
  }

  // ---- search ----
  /** Case-insensitive substring search over cached object and field labels / API names. */
  search(q: string, limit = 200): SearchHit[] {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const objects = (
      this.db
        .prepare(
          `SELECT api_name, label FROM objects WHERE api_name LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' ORDER BY label LIMIT ?`,
        )
        .all(like, like, limit) as { api_name: string; label: string }[]
    ).map((r): SearchHit => ({ kind: 'object', object: r.api_name, label: r.label }));
    const fields = (
      this.db
        .prepare(
          `SELECT object, api_name, label, data_type FROM fields WHERE api_name LIKE ? ESCAPE '\\' OR label LIKE ? ESCAPE '\\' ORDER BY object, label LIMIT ?`,
        )
        .all(like, like, limit) as {
        object: string;
        api_name: string;
        label: string;
        data_type: string;
      }[]
    ).map((r): SearchHit => ({
      kind: 'field',
      object: r.object,
      field: r.api_name,
      label: r.label,
      dataType: r.data_type,
    }));
    return [...objects, ...fields];
  }

  // ---- invalidation ----
  invalidateObject(apiName: string): void {
    this.db.transaction(() => {
      for (const t of [
        'object_info',
        'fields',
        'record_types',
        'picklists',
        'picklist_sets',
        'layouts',
        'actions',
        'related_lists',
      ]) {
        const col = t === 'object_info' ? 'api_name' : 'object';
        this.db.prepare(`DELETE FROM ${t} WHERE ${col} = ?`).run(apiName);
      }
    })();
  }
  invalidateDependents(apiName: string): void {
    this.db.transaction(() => {
      for (const t of ['picklists', 'picklist_sets', 'layouts', 'actions', 'related_lists'])
        this.db.prepare(`DELETE FROM ${t} WHERE object = ?`).run(apiName);
    })();
  }
  invalidateComponents(kind: ComponentKind): void {
    this.db.prepare('DELETE FROM component_sets WHERE kind = ?').run(kind);
    if (kind === 'flexipage') this.db.exec('DELETE FROM lightning_pages;');
    if (kind === 'app') this.db.exec('DELETE FROM page_assignments;');
  }
  clear(): void {
    this.db.exec(
      "DELETE FROM objects; DELETE FROM object_info; DELETE FROM fields; DELETE FROM record_types; DELETE FROM picklists; DELETE FROM picklist_sets; DELETE FROM layouts; DELETE FROM actions; DELETE FROM related_lists; DELETE FROM components; DELETE FROM component_sets; DELETE FROM lightning_pages; DELETE FROM page_assignments; DELETE FROM meta WHERE key <> 'schemaVersion';",
    );
  }
}

export type SearchHit =
  | { kind: 'object'; object: string; label: string }
  | { kind: 'field'; object: string; field: string; label: string; dataType: string };
