/**
 * Fixture metadata variants and a deploy helper for the Dev org (layout robustness runner,
 * M13a layout e2e). Each variant returns { pre?, files, restore }: file contents relative to
 * fixtures/sf-dev-org/force-app/main/default.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const fixtures = join(root, 'fixtures', 'sf-dev-org');
const src = join(fixtures, 'force-app', 'main', 'default');

const LAYOUT = 'layouts/Lead-Lead Layout.layout-meta.xml';
const DF_PAGE = 'flexipages/Lead_Dynamic_Forms.flexipage-meta.xml';
const SIC = 'objects/Lead/fields/SICCode__c.field-meta.xml';
const RT = 'objects/Lead/recordTypes/Saral_Partner.recordType-meta.xml';
const BP = 'objects/Lead/businessProcesses/Saral_Lead_Process.businessProcess-meta.xml';
/** Lead record types need a Lead Process; it has to exist before the record type. */
const businessProcess = `<?xml version="1.0" encoding="UTF-8"?>
<BusinessProcess xmlns="http://soap.sforce.com/2006/04/metadata">
    <fullName>Saral_Lead_Process</fullName>
    <description>SaralAutomation robustness variant.</description>
    <isActive>true</isActive>
${['Open - Not Contacted', 'Working - Contacted', 'Closed - Converted', 'Closed - Not Converted']
  .map(
    (v, i) => `    <values>
        <fullName>${v}</fullName>
        <default>${i === 0}</default>
    </values>`,
  )
  .join('\n')}
</BusinessProcess>
`;
const PERMSET = 'permissionsets/Saral_E2E.permissionset-meta.xml';
const read = (rel) => readFileSync(join(src, rel), 'utf8');

const recordType = (active) => `<?xml version="1.0" encoding="UTF-8"?>
<RecordType xmlns="http://soap.sforce.com/2006/04/metadata">
    <fullName>Saral_Partner</fullName>
    <active>${active}</active>
    <description>SaralAutomation robustness variant (hidden again after the run).</description>
    <businessProcess>Saral_Lead_Process</businessProcess>
    <label>Saral Partner</label>
</RecordType>
`;

/** Each variant returns { files: {relPath: content}, restore: {relPath: content} }. */
export const VARIANTS = {
  'move-field': () => {
    const xml = read(LAYOUT);
    const item =
      /\s*<layoutItems>\s*<behavior>\w+<\/behavior>\s*<field>Phone<\/field>\s*<\/layoutItems>/;
    const m = item.exec(xml);
    if (!m) throw new Error('Phone not found on the Lead layout');
    let out = xml.replace(item, '');
    const anchor = out.indexOf('<label>Additional Information</label>');
    const col = out.indexOf('<layoutColumns>', anchor) + '<layoutColumns>'.length;
    out = out.slice(0, col) + m[0] + out.slice(col);
    return { files: { [LAYOUT]: out }, restore: { [LAYOUT]: xml } };
  },
  /** Dynamic Forms (Sales app Lead page): Phone moves to the top of "More Details". */
  'df-move-field': () => {
    const xml = read(DF_PAGE);
    const item =
      /\s*<itemInstances>\s*<fieldInstance>(?:(?!<\/itemInstances>)[\s\S])*?<fieldItem>Record\.Phone<\/fieldItem>[\s\S]*?<\/itemInstances>/;
    const m = item.exec(xml);
    if (!m) throw new Error('Phone not found on Lead_Dynamic_Forms');
    let out = xml.replace(item, '');
    // The first column facet of "More Details" is Facet-s2c1: its items come before its <name>.
    const at = out.indexOf(
      '<flexiPageRegions>',
      out.lastIndexOf('</flexiPageRegions>', out.indexOf('<name>Facet-s2c1</name>')),
    );
    const start = at + '<flexiPageRegions>'.length;
    out = out.slice(0, start) + m[0] + out.slice(start);
    return { files: { [DF_PAGE]: out }, restore: { [DF_PAGE]: xml } };
  },
  'rename-section': () => {
    const xml = read(LAYOUT);
    const out = xml.replace(
      '<label>Lead Information</label>',
      '<label>Lead Details Renamed</label>',
    );
    if (out === xml) throw new Error('Section "Lead Information" not found');
    return { files: { [LAYOUT]: out }, restore: { [LAYOUT]: xml } };
  },
  'relabel-field': () => {
    const xml = read(SIC);
    const out = xml.replace('<label>SIC Code</label>', '<label>SIC Code Renamed</label>');
    return { files: { [SIC]: out }, restore: { [SIC]: xml } };
  },
  'record-type': () => {
    const ps = read(PERMSET);
    const visible = ps.replace(
      '    <hasActivationRequired>',
      `    <recordTypeVisibilities>
        <recordType>Lead.Saral_Partner</recordType>
        <visible>true</visible>
    </recordTypeVisibilities>
    <hasActivationRequired>`,
    );
    // Record types cannot be deleted through the Metadata API, and Salesforce refuses to deactivate
    // the only active Lead record type. Restore = take visibility away again: the record type and
    // its Lead Process stay in the org, unavailable to the test user, so New Lead is as before.
    return {
      pre: { [BP]: businessProcess },
      files: { [RT]: recordType(true), [PERMSET]: visible },
      restore: { [PERMSET]: ps },
    };
  },
};

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, {
    cwd: root,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    ...opts,
  });
  return { ok: r.status === 0, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

/** One-line summary of a failed `sf project deploy --json` result. */
function deployProblems(out) {
  try {
    const json = JSON.parse(out.slice(out.indexOf('{')));
    const failures =
      json.result?.details?.componentFailures ?? json.data?.details?.componentFailures;
    const list = [failures ?? []].flat().map((f) => `${f.fullName}: ${f.problem}`);
    return list.length ? list.join('; ') : (json.message ?? out.slice(-300));
  } catch {
    return out.slice(-300).replace(/\s+/g, ' ');
  }
}

/** Deploys `files` (paths relative to force-app/main/default) from a throwaway SFDX project. */
export function deploy(files, label, alias = process.env.SARAL_SF_CLI_ALIAS) {
  if (!alias) throw new Error('Set SARAL_SF_CLI_ALIAS (e.g. saral-dev).');
  mkdirSync(join(root, 'test-results'), { recursive: true });
  const dir = mkdtempSync(join(root, 'test-results', 'variant-'));
  try {
    cpSync(join(fixtures, 'sfdx-project.json'), join(dir, 'sfdx-project.json'));
    for (const [rel, content] of Object.entries(files)) {
      const p = join(dir, 'force-app', 'main', 'default', rel);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, content);
    }
    const r = run('sf', ['project', 'deploy', 'start', '-o', alias, '-d', 'force-app', '--json'], {
      cwd: dir,
    });
    if (!r.ok) throw new Error(`${label} deploy failed: ${deployProblems(r.out)}`);
  } finally {
    // Windows may still hold the folder briefly after sf exits; leftovers live in test-results/.
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
    } catch {
      /* ignored */
    }
  }
}
