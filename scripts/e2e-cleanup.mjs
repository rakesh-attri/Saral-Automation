#!/usr/bin/env node
/**
 * Deletes records left behind by e2e runs (interrupted tests skip their own cleanup).
 * Matches only the names the e2e suites create. Never touches users or metadata.
 *
 *   SARAL_SF_CLI_ALIAS=saral-dev node scripts/e2e-cleanup.mjs [--dry-run]
 */
import { spawnSync } from 'node:child_process';

const alias = process.env.SARAL_SF_CLI_ALIAS;
if (!alias) {
  console.error('Set SARAL_SF_CLI_ALIAS (e.g. saral-dev).');
  process.exit(2);
}
const dry = process.argv.includes('--dry-run');

const QUERIES = [
  [
    'Lead',
    "SELECT Id FROM Lead WHERE Company LIKE 'M4%' OR Company LIKE 'Robust%' OR LastName LIKE 'M4 %' OR LastName LIKE 'Probe%'",
  ],
  // M8: data-driven Leads, API step records, Studio flow records (children before parents).
  ['Opportunity', "SELECT Id FROM Opportunity WHERE Account.Name LIKE 'M8 %'"],
  ['Contact', "SELECT Id FROM Contact WHERE Account.Name LIKE 'M8 %'"],
  [
    'Lead',
    "SELECT Id FROM Lead WHERE (LastName LIKE 'M8 %' OR Company LIKE 'M8 %') AND IsConverted = false",
  ],
  // M11: the sample project's data-driven Leads (data/leads.csv) left by interrupted plan runs.
  ['Lead', "SELECT Id FROM Lead WHERE LastName LIKE 'Rowtest %' AND IsConverted = false"],
  ['Project__c', "SELECT Id FROM Project__c WHERE Name LIKE 'M4%'"],
  ['Account', "SELECT Id FROM Account WHERE Name LIKE 'M4 Lookup Target%' OR Name LIKE 'M8 %'"],
  // M12a-7 journey: Accounts (J07, E3, data rows J18), Opportunities (J17), converted Leads (J19).
  [
    'Opportunity',
    "SELECT Id FROM Opportunity WHERE Name LIKE 'QA Opp%' OR Name LIKE 'QA Lead%' OR Account.Name LIKE 'QA %'",
  ],
  ['Contact', "SELECT Id FROM Contact WHERE LastName LIKE 'QA Lead%' OR Account.Name LIKE 'QA %'"],
  ['Lead', "SELECT Id FROM Lead WHERE LastName LIKE 'QA Lead%' OR Company LIKE 'QA Lead%'"],
  [
    'Account',
    "SELECT Id FROM Account WHERE Name LIKE 'QA Acc%' OR Name LIKE 'QA Lead%' OR Name LIKE 'QA Opp%' OR Name LIKE 'Café Ünïcode%'",
  ],
];

/** Session from the CLI alias (`sf org display`; args have no spaces, so the shell is safe). */
function session() {
  const r = spawnSync('sf', ['org', 'display', '-o', alias, '--json'], {
    encoding: 'utf8',
    shell: process.platform === 'win32',
  });
  const json = JSON.parse(r.stdout || '{}');
  if (json.status !== 0 || !json.result?.accessToken)
    throw new Error(`sf org display failed: ${json.message ?? r.stderr}`);
  let token = json.result.accessToken;
  // Newer CLIs mask the token in `org display`; fetch it explicitly then.
  if (!/^00D\w+!/.test(token)) {
    const t = spawnSync('sf', ['org', 'auth', 'show-access-token', '-o', alias, '--json'], {
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    token = JSON.parse(t.stdout || '{}').result?.accessToken ?? token;
  }
  return { url: json.result.instanceUrl, token, v: '62.0' };
}

const s = session();
async function api(path, init = {}) {
  const res = await fetch(`${s.url}/services/data/v${s.v}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${s.token}`, 'Content-Type': 'application/json' },
  });
  if (!res.ok)
    throw new Error(
      `${init.method ?? 'GET'} ${path.split('?')[0]}: ${res.status} ${await res.text()}`,
    );
  return res.status === 204 ? null : res.json();
}

let total = 0;
for (const [object, soql] of QUERIES) {
  const ids = (await api(`/query?q=${encodeURIComponent(soql)}`)).records.map((r) => r.Id);
  console.log(`${object}: ${ids.length} record(s)${dry ? ' (dry run)' : ''}`);
  if (dry || ids.length === 0) continue;
  for (let i = 0; i < ids.length; i += 200) {
    const batch = ids.slice(i, i + 200).join(',');
    const results = await api(`/composite/sobjects?ids=${batch}&allOrNone=false`, {
      method: 'DELETE',
    });
    for (const r of results) if (!r.success) console.warn(`  ${r.id}: ${JSON.stringify(r.errors)}`);
    total += results.filter((r) => r.success).length;
  }
}
console.log(dry ? 'Dry run: nothing deleted.' : `Deleted ${total} record(s).`);
