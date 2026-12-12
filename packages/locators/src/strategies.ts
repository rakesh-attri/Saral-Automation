import type { Locator } from 'playwright';
import type { Surface } from './frame';
import type { PageObjectResolver, StrategyName } from './types';

/** Layout-item host elements across LWC record forms, Dynamic Forms and older Aura forms. */
export const LAYOUT_ITEM =
  'records-record-layout-item, record_flexipage-record-field, force-record-layout-item';

/**
 * Compound fields: sub-field API name → `data-field` key inside `lightning-input-name` /
 * `lightning-input-address`. Matched on the API name suffix so `BillingStreet`, `MailingCity` work.
 */
const COMPOUND: [RegExp, string][] = [
  [/^Salutation$/, 'salutation'],
  [/^FirstName$/, 'firstName'],
  [/^MiddleName$/, 'middleName'],
  [/^LastName$/, 'lastName'],
  [/^Suffix$/, 'suffix'],
  [/Street$/, 'street'],
  [/City$/, 'city'],
  [/PostalCode$/, 'postalCode'],
  [/(StateCode|State)$/, 'province'],
  [/(CountryCode|Country)$/, 'country'],
];

/** Parent compound field: `LastName` → `Name`, `BillingCity` → `BillingAddress`, `City` → `Address`. */
export function compoundParent(field: string): string | null {
  const key = compoundKey(field);
  if (!key) return null;
  if (['salutation', 'firstName', 'middleName', 'lastName', 'suffix'].includes(key)) return 'Name';
  const prefix = field.replace(/(Street|City|PostalCode|StateCode|State|CountryCode|Country)$/, '');
  return `${prefix}Address`;
}

export function compoundKey(field: string): string | null {
  for (const [re, key] of COMPOUND) if (re.test(field)) return key;
  return null;
}

export interface StrategyInput {
  page: Surface;
  scope: Locator;
  object: string;
  field: string;
  /** Label of the layout item that holds the field (e.g. "Lead Status", "Name"). */
  itemLabel: string | null;
  /** Field label from object metadata (e.g. "Status", "First Name"). */
  fieldLabel: string | null;
  pageObject?: PageObjectResolver | undefined;
}

export type Candidate = (i: StrategyInput) => Locator | Promise<Locator> | null;

const css = (s: string) => s.replace(/["\\]/g, '\\$&');

/** Each strategy yields host locators; the first that matches exactly one visible element wins. */
export const FIELD_CHAIN: [StrategyName, Candidate[]][] = [
  [
    'selectionName',
    [
      // The marker sits inside the layout item's shadow root while the inputs are slotted light DOM,
      // so the host is the layout item that contains the marker.
      (i) => i.scope.locator(LAYOUT_ITEM).filter({ has: i.page.locator(selectionName(i)) }),
      (i) => i.scope.locator(selectionName(i)),
      // Compound sub-field (LastName, BillingCity): the marker names the parent (Name, BillingAddress).
      (i) => {
        const parent = compoundParent(i.field);
        return parent
          ? i.scope
              .locator(LAYOUT_ITEM)
              .filter({ has: i.page.locator(selectionName({ ...i, field: parent })) })
          : null;
      },
    ],
  ],
  [
    'fieldName',
    [
      (i) =>
        i.scope.locator(
          `lightning-input-field[field-name="${css(i.field)}"], [data-field-name="${css(i.field)}"]`,
        ),
      (i) =>
        i.itemLabel
          ? i.scope.locator(`records-record-layout-item[field-label="${css(i.itemLabel)}"]`)
          : null,
      (i) =>
        i.scope
          .locator('records-record-layout-item')
          .filter({ has: i.page.locator(`[name="${css(i.field)}"]`) }),
    ],
  ],
  [
    'layoutLabel',
    [(i: StrategyInput) => i.itemLabel, (i: StrategyInput) => i.fieldLabel].map(
      (get): Candidate =>
        (i) => {
          const label = get(i);
          if (!label) return null;
          return i.scope.locator(LAYOUT_ITEM).filter({
            has: i.page
              .locator('label, .test-id__field-label, span.slds-form-element__label, legend')
              .getByText(label, { exact: true }),
          });
        },
    ),
  ],
  [
    'accessibleName',
    [
      (i) => (i.fieldLabel ? i.scope.getByLabel(i.fieldLabel, { exact: true }) : null),
      (i) => (i.itemLabel ? i.scope.getByLabel(i.itemLabel, { exact: true }) : null),
    ],
  ],
  ['pageObject', [(i) => (i.pageObject ? i.pageObject(i.scope, i.page) : null)]],
];

export interface ButtonInput {
  page: Surface;
  scope: Locator;
  name: string;
  pageObject?: PageObjectResolver | undefined;
}
export type ButtonCandidate = (i: ButtonInput) => Locator | Promise<Locator> | null;

export const BUTTON_CHAIN: [StrategyName, ButtonCandidate[]][] = [
  [
    'buttonName',
    [
      (i) =>
        i.scope.locator(
          ['button', 'input[type="button"]', 'input[type="submit"]']
            .map((t) => `${t}[name="${css(i.name)}"]`)
            .join(', '),
        ),
      (i) => i.scope.locator(`[data-target-selection-name$=".${css(i.name)}"] button`),
    ],
  ],
  [
    'accessibleName',
    [
      (i) => i.scope.getByRole('button', { name: i.name, exact: true }),
      (i) => i.scope.getByRole('menuitem', { name: i.name, exact: true }),
    ],
  ],
  ['pageObject', [(i) => (i.pageObject ? i.pageObject(i.scope, i.page) : null)]],
];

function selectionName(i: StrategyInput): string {
  return `[data-target-selection-name="sfdc:RecordField.${css(i.object)}.${css(i.field)}"]`;
}
