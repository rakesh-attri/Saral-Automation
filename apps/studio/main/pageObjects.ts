import { readFile, rm } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative } from 'node:path';
import {
  PAGE_OBJECT_PATH,
  PageObjectSchema,
  parseYaml,
  renamePageObjectRefs,
  toYaml,
  type PageObject,
  type PoElement,
} from '@saral/model';
import { loadProject, saveFile } from '@saral/model/node';
import type { DocumentStore } from './documents';

/** A project-relative `pageobjects/**\/*.po.yaml` path; refuses anything else. */
export function poPath(root: string, rel: string): string {
  const p = rel.replace(/\\/g, '/');
  const r = relative(root, join(root, normalize(p)));
  if (r.startsWith('..') || isAbsolute(r) || !PAGE_OBJECT_PATH.test(p))
    throw new Error(`${rel} is not a page object path (pageobjects/**/*.po.yaml)`);
  return p;
}

export interface PageObjectDto {
  path: string;
  /** Parsed page object; null when the file has errors (`error`). */
  pageObject: PageObject | null;
  source: string;
  error: string | null;
}

export async function listPageObjects(root: string): Promise<{ path: string; name: string }[]> {
  const p = await loadProject(root);
  return Object.entries(p.pageObjects)
    .map(([path, po]) => ({ path, name: po.name }))
    .sort((a, b) => a.path.localeCompare(b.path));
}

export async function readPageObject(root: string, rel: string): Promise<PageObjectDto> {
  const path = poPath(root, rel);
  const source = await readFile(join(root, path), 'utf8');
  try {
    return { path, pageObject: parseYaml(source, PageObjectSchema, path), source, error: null };
  } catch (e) {
    return { path, pageObject: null, source, error: (e as Error).message };
  }
}

/** Saves from the form (object) or the source view (YAML text); validated either way. */
export async function savePageObject(
  root: string,
  rel: string,
  value: PageObject | string,
): Promise<PageObjectDto> {
  const path = poPath(root, rel);
  const po = typeof value === 'string' ? parseYaml(value, PageObjectSchema, path) : value;
  await saveFile(root, path, 'pageObject', po);
  return readPageObject(root, path);
}

/**
 * New page-object element from the Saral Recorder: adds (or replaces, same name) the element in
 * the page object, creating the file when it does not exist yet.
 */
export async function addPoElement(
  root: string,
  rel: string,
  element: PoElement,
  name?: string,
): Promise<PageObjectDto> {
  const path = poPath(root, rel);
  let po: PageObject;
  try {
    po = parseYaml(await readFile(join(root, path), 'utf8'), PageObjectSchema, path);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
    po = PageObjectSchema.parse({
      name: name ?? path.replace(/^.*\//, '').replace(/\.po\.ya?ml$/, ''),
    });
  }
  const elements = po.elements.filter((x) => x.name !== element.name);
  if (po.tables.some((t) => t.name === element.name))
    throw new Error(`${po.name} already has a table named ${element.name}`);
  return savePageObject(root, path, { ...po, elements: [...elements, element] });
}

/**
 * Rename or move a page object (`to` path) and / or rename one of its elements; rewrites every
 * test that references it. Tests with unsaved edits must be saved first.
 */
export async function renamePageObject(
  root: string,
  docs: DocumentStore,
  input: { from: string; to?: string; element?: { from: string; to: string } },
): Promise<{ path: string; tests: string[] }> {
  const from = poPath(root, input.from);
  const to = input.to ? poPath(root, input.to) : from;
  const project = await loadProject(root);
  const po = project.pageObjects[from];
  if (!po) throw new Error(`${from} is not a valid page object`);
  if (to !== from && project.pageObjects[to]) throw new Error(`${to} already exists`);
  const r = { from, to, ...(input.element ? { element: input.element } : {}) };
  const changes = Object.entries(project.tests)
    .map(([path, test]) => ({ path, ...renamePageObjectRefs(test, r) }))
    .filter((c) => c.changed > 0);
  const dirty = new Set(docs.dirty(root).map((d) => d.relPath));
  const blocked = changes.filter((c) => dirty.has(c.path)).map((c) => c.path);
  if (blocked.length) throw new Error(`Save or discard your edits first: ${blocked.join(', ')}`);
  let next: PageObject = po;
  if (input.element) {
    const { from: a, to: b } = input.element;
    if ([...po.elements, ...po.tables].some((x) => x.name === b))
      throw new Error(`${po.name} already has ${b}`);
    next = {
      ...po,
      elements: po.elements.map((x) => (x.name === a ? { ...x, name: b } : x)),
      tables: po.tables.map((x) => (x.name === a ? { ...x, name: b } : x)),
    };
  }
  toYaml(next, PageObjectSchema, to);
  await saveFile(root, to, 'pageObject', next);
  if (to !== from) await rm(join(root, from));
  for (const c of changes) await saveFile(root, c.path, 'test', c.test);
  return { path: to, tests: changes.map((c) => c.path) };
}
