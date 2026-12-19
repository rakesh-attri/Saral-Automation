import type { FieldMeta, LayoutMeta, LayoutMode, PageObject, PicklistMeta } from '@saral/model';
import type { Locator } from 'playwright';
import type { Surface } from './frame';

/** The metadata the locator engine needs. `MetadataService` from @saral/metadata satisfies it. */
export interface MetadataSource {
  field(object: string, field: string): Promise<FieldMeta | null>;
  layout(object: string, mode: LayoutMode, recordTypeId?: string | null): Promise<LayoutMeta>;
  picklist?(
    object: string,
    field: string,
    recordTypeId?: string | null,
  ): Promise<PicklistMeta | null>;
  /** Compact layout: Record header title and Highlights field labels (M12a-5). */
  compactLayout?(object: string, recordTypeId?: string | null): Promise<LayoutMeta>;
}

/** Names of the strategies in resolution order (spec §5). */
export const FIELD_STRATEGIES = [
  'selectionName',
  'fieldName',
  'layoutLabel',
  'accessibleName',
  'pageObject',
] as const;
export const BUTTON_STRATEGIES = ['buttonName', 'accessibleName', 'pageObject'] as const;
/** Record page regions (M12a-5). */
export const REGION_STRATEGIES = [
  'recordHeader',
  'highlightsLabel',
  'pathStage',
  'relatedListHeader',
] as const;
/** Salesforce controls (M12a-5). */
export const CONTROL_STRATEGIES = ['controlRole', 'controlLabel', 'smartLocator'] as const;
export type StrategyName =
  | (typeof FIELD_STRATEGIES)[number]
  | (typeof BUTTON_STRATEGIES)[number]
  | (typeof REGION_STRATEGIES)[number]
  | (typeof CONTROL_STRATEGIES)[number];

/** User-defined fallback (from a page object); gets the active scope and returns a locator. */
export type PageObjectResolver = (scope: Locator, page: Surface) => Locator | Promise<Locator>;

export interface ResolveOptions {
  metadata?: MetadataSource;
  /** Overall time budget for the strategy chain (polls until one matches). Default 15 s. */
  timeoutMs?: number;
  pageObject?: PageObjectResolver;
  /** The Page object a `poField` target names (loaded by the caller). */
  pageObjectDef?: PageObject;
  /** Explicit label override (otherwise layout item label, then field label). */
  label?: string;
}

export type ScopeKind = 'modal' | 'consoleTab' | 'page';

export interface ScopeInfo {
  kind: ScopeKind;
  locator: Locator;
}

export interface Resolved {
  /** Host element for the target: the layout item for a field, the button itself for a button. */
  locator: Locator;
  strategy: StrategyName;
  /** Strategies tried before the winner, in order. */
  tried: StrategyName[];
  scope: ScopeKind;
  /** Label used for label-based strategies. */
  label: string | null;
  field: FieldMeta | null;
  /** Compound sub-field key (`firstName`, `street`, …) when the field lives inside Name / Address. */
  subField: string | null;
  /**
   * Position of the locator that matched in a Smart locator's or page-object element's ranked
   * list (M12a-5): above 0 a Fallback locator healed the step.
   */
  matchedIndex?: number;
  /** That locator in words (`role button "Add task"`). */
  matched?: string;
}
