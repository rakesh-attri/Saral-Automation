import type { PageContext, Target } from '@saral/model';
import { adapterFor, type AdapterContext, type FieldAdapter } from './adapters';
import { pageLocale, type LocaleInfo } from './locale';
import { topPage, type Surface } from './frame';
import { resolve } from './resolve';
import type { ResolveOptions, Resolved } from './types';

export const PACKAGE_NAME = '@saral/locators';
export * from './types';
export * from './scope';
export * from './strategies';
export * from './resolve';
export * from './adapters';
export * from './locale';
export * from './deepQuery';
export * from './frame';
export * from './layout';

export interface FieldHandle {
  resolved: Resolved;
  adapter: FieldAdapter;
  set(value: string): Promise<void>;
  selectByPosition(index: number): Promise<string>;
  clear(): Promise<void>;
  read(): Promise<string>;
  /** Picklist option labels the field offers now; throws for other field types. */
  options(): Promise<string[]>;
}

export interface FieldHandleOptions extends ResolveOptions {
  locale?: LocaleInfo;
  /** Per-action timeout for the adapter. Default 10 s. */
  actionTimeoutMs?: number;
}

/** Resolves an `sfField` target and binds the type adapter chosen from its metadata. */
export async function fieldHandle(
  target: Extract<Target, { kind: 'sfField' }>,
  pageContext: PageContext,
  /** The page, or the frame of the step's Frame scope. */
  page: Surface,
  opts: FieldHandleOptions = {},
): Promise<FieldHandle> {
  const resolved = await resolve(target, pageContext, page, opts);
  const adapter = await adapterFor(resolved.field, resolved);
  const ctx: AdapterContext = {
    page,
    resolved,
    locale: opts.locale ?? (await pageLocale(topPage(page))),
    timeoutMs: opts.actionTimeoutMs ?? 10_000,
  };
  return {
    resolved,
    adapter,
    set: (v) => adapter.set(ctx, v),
    selectByPosition: (i) => {
      if (!adapter.selectByPosition)
        throw new Error(`${adapter.kind} fields have no index selection`);
      return adapter.selectByPosition(ctx, i);
    },
    clear: () => adapter.clear(ctx),
    read: () => adapter.read(ctx),
    options: async () => {
      if (!adapter.options) throw new Error(`${adapter.kind} fields have no options to list`);
      return adapter.options(ctx);
    },
  };
}
export * from './pageObject';
export * from './table';
export * from './regions';
export * from './controls';
export * from './smart';
