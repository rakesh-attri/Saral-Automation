import { join } from 'node:path';
import {
  PASSWORD_SECRET_REF,
  PasswordVariableSchema,
  PoElementSchema,
  ReloadModeSchema,
} from '@saral/model';
import { createProject, isProjectDir } from '@saral/model/node';
import type { AppInfo, IpcHandlers } from '../shared/ipc';
import { readTest, snapshotProject } from './project';
import { createConnectionService, type ConnectionDeps } from './connections';
import { MemorySecretStore } from '@saral/metadata';
import { createMetadataManager, type MetadataDeps } from './metadata';
import { createBuilderHost, type BuilderDeps } from './builder';
import { createTest, saveTest } from './tests';
import { createDocumentStore, type DocumentStore } from './documents';
import { findProjectUsages } from './usages';
import { validateProjectFiles } from './validate';
import {
  addPoElement,
  listPageObjects,
  readPageObject,
  renamePageObject,
  savePageObject,
} from './pageObjects';
import { previewData } from '@saral/engine';
import { createRunHost, type RunHostDeps } from './runs';
import type { PlanRunInput, RunDebugCommand, RunStartInput } from '../shared/ipc';
import { createPlan, readPlan, savePlan } from './plans';
import { createGitService, type GitDeps } from './git';
import { createProxyService } from './proxies';

export interface RecentStore {
  list(): Promise<string[]>;
  add(root: string): Promise<void>;
}

export interface HandlerDeps {
  getAppInfo: () => AppInfo;
  /** Shows a native folder picker; resolves to null when cancelled. */
  pickDirectory?: (title: string) => Promise<string | null>;
  recent?: RecentStore;
  connections?: ConnectionDeps;
  metadata?: MetadataDeps;
  /** Builder host; `metadata` and `secrets` are wired from the handlers' own services. */
  builder?: Omit<BuilderDeps, 'metadata' | 'secrets' | 'docs'>;
  /** Open test documents, shared by tree edits and the Builder. */
  docs?: DocumentStore;
  /** Run view host; `secrets` and `docs` are wired from the handlers' own services. */
  runs?: Omit<RunHostDeps, 'secrets' | 'docs'>;
  git?: GitDeps;
  /** Test proxy time limit (ms). */
  proxyTimeoutMs?: number;
}

const noRecent: RecentStore = { list: async () => [], add: async () => undefined };

export function createHandlers(deps: HandlerDeps): IpcHandlers {
  const pick = deps.pickDirectory ?? (async () => null);
  const recent = deps.recent ?? noRecent;
  const secrets = deps.connections?.secrets ?? deps.metadata?.secrets ?? new MemorySecretStore();
  const conns = createConnectionService(deps.connections ?? { secrets });
  const md = createMetadataManager(
    deps.metadata ?? { secrets: deps.connections?.secrets ?? new MemorySecretStore() },
  );
  const svc = md.service;
  const docs = deps.docs ?? createDocumentStore({ emit: () => undefined });
  const builder = createBuilderHost({
    profileRoot: '.saral-builder-profiles',
    emit: () => undefined,
    ...deps.builder,
    secrets: deps.connections?.secrets ?? deps.metadata?.secrets ?? new MemorySecretStore(),
    metadata: svc,
    docs,
  });

  const runs = createRunHost({
    emit: () => undefined,
    recorderBrowser: () => builder.openBrowser(),
    ...deps.runs,
    secrets,
    docs,
  });

  const git = createGitService(deps.git);
  const proxies = createProxyService({
    secrets,
    ...(deps.proxyTimeoutMs ? { timeoutMs: deps.proxyTimeoutMs } : {}),
  });

  const open = async (root: string) => {
    if (!(await isProjectDir(root))) throw new Error(`No saral.project.yaml in ${root}`);
    await recent.add(root);
    return snapshotProject(root);
  };

  return {
    'app:getInfo': () => deps.getAppInfo(),
    'app:ping': (message) => `pong: ${message}`,
    'project:recent': () => recent.list(),
    'project:open': (root) => open(root),
    'project:pickAndOpen': async () => {
      const dir = await pick('Open SaralAutomation project');
      return dir ? open(dir) : null;
    },
    'project:pickAndCreate': async (name) => {
      const trimmed = name.trim();
      if (!/^[\w][\w .-]*$/.test(trimmed))
        throw new Error('Project name may use letters, digits, space, . - _');
      const parent = await pick('Choose a folder for the new project');
      if (!parent) return null;
      const dir = join(parent, trimmed);
      await createProject(dir, trimmed);
      return open(dir);
    },
    'project:readTest': (root, relPath) => readTest(root, relPath),
    'project:findUsages': (root, query) => findProjectUsages(root, docs, query),
    'project:validate': (root) => validateProjectFiles(root, docs),
    'data:preview': (root, relPath, sheet) => previewData(root, relPath, sheet ?? undefined),
    'connection:list': (root) => conns.list(root),
    'connection:save': (root, input) => conns.save(root, input),
    'secret:setPassword': async (key, value) => {
      const k = PasswordVariableSchema.shape.key.parse(key);
      if (!value) throw new Error('Enter a value to store');
      await secrets.set(PASSWORD_SECRET_REF, k, value);
      return null;
    },
    'secret:deletePassword': async (key) => {
      await secrets.delete(PASSWORD_SECRET_REF, PasswordVariableSchema.shape.key.parse(key));
      return null;
    },
    'secret:passwordStatus': async (keys) => {
      const out: Record<string, boolean> = {};
      for (const k of keys) out[k] = (await secrets.get(PASSWORD_SECRET_REF, k)) !== null;
      return out;
    },
    'connection:delete': async (root, name) => {
      await conns.remove(root, name);
      return null;
    },
    'connection:test': (root, name) => conns.test(root, name),
    'connection:authorizeWeb': async (root, name) => {
      await conns.authorize(root, name);
      return null;
    },
    'connection:openBrowser': (root, name) => conns.openBrowser(root, name),
    'environment:list': (root) => conns.listEnvironments(root),
    'environment:saveOverride': (root, envPath, name, override) =>
      conns.saveOverride(root, envPath, name, override),
    'metadata:status': (root, conn) => md.status(root, conn),
    'metadata:objects': async (root, conn) => (await svc(root, conn)).listObjects(),
    'metadata:object': async (root, conn, obj) => (await svc(root, conn)).getObject(obj),
    'metadata:picklists': async (root, conn, obj, rt) => (await svc(root, conn)).picklists(obj, rt),
    'metadata:layout': async (root, conn, obj, mode, rt) =>
      (await svc(root, conn)).layout(obj, mode, rt),
    'metadata:actions': async (root, conn, obj) => (await svc(root, conn)).actions(obj),
    'metadata:components': async (root, conn, kind) => (await svc(root, conn)).components(kind),
    'metadata:search': async (root, conn, q) => (await svc(root, conn)).searchFields(q),
    'metadata:reload': async (root, conn, mode) => {
      const r = await (await svc(root, conn)).reload(ReloadModeSchema.parse(mode));
      if (mode !== 'reconnect') await md.rewarm(root, conn);
      return r;
    },
    'test:create': (root, input) => createTest(root, input),
    'test:save': (root, rel, test) => saveTest(root, rel, test),
    'doc:open': (root, rel) => docs.open(root, rel),
    'doc:apply': (root, rel, op) => docs.apply(root, rel, op),
    'doc:undo': (root, rel) => docs.undo(root, rel),
    'doc:redo': (root, rel) => docs.redo(root, rel),
    'doc:save': (root, rel) => docs.save(root, rel),
    'doc:discard': (root, rel) => docs.discard(root, rel ?? undefined),
    'doc:dirty': (root) => docs.dirty(root).map((d) => d.relPath),
    'doc:restoreDraft': (root, rel) => docs.restoreDraft(root, rel),
    'doc:discardDraft': (root, rel) => docs.discardDraft(root, rel),
    'doc:drafts': (root) => docs.drafts(root),
    'builder:launch': (root, conn, rel) => builder.launch(root, conn, rel),
    'builder:state': () => builder.state(),
    'builder:setTest': (rel) => builder.setTest(rel),
    'builder:close': async () => {
      await builder.close();
      return null;
    },
    'builder:add': (input) => builder.add(input),
    'builder:rerun': (input) => builder.rerun(input),
    'builder:variables': () => builder.variables(),
    'builder:testLocator': (target, page, frame) => builder.testLocator(target, page, frame),
    'builder:testPoLocators': (locators, frame) => builder.testPoLocators(locators, frame),
    'builder:addRequired': (page, selectedId) => builder.addRequired(page, selectedId),
    'po:list': (root) => listPageObjects(root),
    'po:read': (root, rel) => readPageObject(root, rel),
    'po:save': (root, rel, value) => savePageObject(root, rel, value),
    'po:addElement': (root, rel, element, name) =>
      addPoElement(root, rel, PoElementSchema.parse(element), name ?? undefined),
    'po:rename': (root, input) => renamePageObject(root, docs, input),
    'builder:refreshLocators': (target, page, frame) =>
      builder.refreshLocators(target, page, frame),
    'builder:acceptNav': (proposal, selectedId) => builder.acceptNav(proposal, selectedId),
    'builder:storeRecordId': (stepId, name, recordId) =>
      builder.storeRecordId(stepId, name, recordId),
    'builder:setRecordClicks': (on) => builder.setRecordClicks(on),
    'builder:setCursor': (stepId) => {
      builder.setCursor(stepId);
      return null;
    },
    'run:start': (root, input) => runs.start(root, input as RunStartInput),
    'run:stop': (id) => runs.stop(id),
    'run:debug': (id, cmd) => runs.debug(id, cmd as RunDebugCommand),
    'run:variables': (id) => runs.variables(id),
    'run:setVariable': (id, name, value) => runs.setVariable(id, name, String(value)),
    'run:applyEdits': (id) => runs.applyEdits(id),
    'run:rerunFailed': (id) => runs.rerunFailed(id),
    'run:stepBack': (id) => runs.stepBack(id),
    'run:testsIn': (root, folder) => runs.testsIn(root, folder),
    'run:screenshot': (root, path) => runs.screenshot(root, path),
    'reports:list': (root) => runs.history(root),
    'reports:compare': (root, a, b) => runs.compare(root, a, b),
    'reports:consolidate': (root, dirs) => runs.consolidate(root, dirs),
    'reports:open': (root, dir, format) => runs.openReport(root, dir, format),
    'plan:read': (root, rel) => readPlan(root, rel),
    'plan:save': (root, rel, plan) => savePlan(root, rel, plan),
    'plan:create': (root, name) => createPlan(root, name),
    'plan:run': (root, input) => runs.startPlan(root, input as PlanRunInput),
    'git:status': (root) => git.status(root),
    'git:clone': async (url, folder) => {
      const parent = await pick('Choose a folder for the cloned project');
      if (!parent) return null;
      const dir = await git.clone(url, parent, folder);
      if (!(await isProjectDir(dir)))
        throw new Error(`Cloned into ${dir}, but it has no saral.project.yaml`);
      return open(dir);
    },
    'git:stage': (root, paths) => git.stage(root, paths),
    'git:unstage': (root, paths) => git.unstage(root, paths),
    'git:commit': (root, message) => git.commit(root, message),
    'git:push': (root) => git.push(root),
    'git:pull': (root) => git.pull(root),
    'git:branches': (root) => git.branches(root),
    'git:checkout': (root, branch) => git.checkout(root, branch),
    'git:createBranch': (root, branch) => git.createBranch(root, branch),
    'proxy:list': (root) => proxies.list(root),
    'proxy:save': (root, input) => proxies.save(root, input),
    'proxy:delete': (root, name) => proxies.remove(root, name),
    'proxy:select': (root, name) => proxies.select(root, name),
    'proxy:test': (root, name) => proxies.test(root, name),
    'builder:launchWeb': (root, url, rel) => builder.launchWeb(root, url, rel),
  };
}
