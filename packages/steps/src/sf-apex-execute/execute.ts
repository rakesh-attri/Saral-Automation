import type { RunContext, StepExecutor } from '@saral/engine';
import type { SfApexExecuteStep } from '@saral/model';
import { describe, schema } from './schema';

type Conn = Awaited<ReturnType<RunContext['api']>>['conn'];

const DEBUG_LEVEL = 'SaralAutomation';
const soqlTime = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Keeps the lines of a debug log the filter selects. */
export function filterLog(log: string, filter: string): string {
  if (filter === 'all') return log;
  const lines = log.split(/\r?\n/);
  if (filter === 'userDebug')
    return lines
      .filter((l) => l.includes('|USER_DEBUG|'))
      .map((l) => l.replace(/^.*?\|USER_DEBUG\|\[\d+\]\|[A-Z]+\|/, ''))
      .join('\n');
  const re = new RegExp(filter);
  return lines.filter((l) => re.test(l)).join('\n');
}

/**
 * Makes sure the user's Apex runs are logged: reuses an active USER_DEBUG trace flag, else adds
 * one (with the SaralAutomation debug level) for 15 minutes. Returns the id to remove afterwards.
 */
async function traceUser(conn: Conn, userId: string): Promise<string | null> {
  const now = new Date();
  const flags = await conn.tooling.query<{ Id: string; ExpirationDate: string }>(
    `SELECT Id, ExpirationDate FROM TraceFlag WHERE TracedEntityId = '${userId}' AND LogType = 'USER_DEBUG'`,
  );
  if (flags.records.some((f) => new Date(f.ExpirationDate) > new Date(now.getTime() + 60_000)))
    return null;
  for (const f of flags.records) await conn.tooling.sobject('TraceFlag').destroy(f.Id);
  const levels = await conn.tooling.query<{ Id: string }>(
    `SELECT Id FROM DebugLevel WHERE DeveloperName = '${DEBUG_LEVEL}'`,
  );
  let levelId = levels.records[0]?.Id;
  if (!levelId) {
    const r = (await conn.tooling.sobject('DebugLevel').create({
      DeveloperName: DEBUG_LEVEL,
      MasterLabel: DEBUG_LEVEL,
      ApexCode: 'FINEST',
      ApexProfiling: 'INFO',
      Callout: 'INFO',
      Database: 'INFO',
      System: 'DEBUG',
      Validation: 'INFO',
      Visualforce: 'INFO',
      Workflow: 'INFO',
    })) as { id?: string };
    levelId = r.id;
  }
  const flag = (await conn.tooling.sobject('TraceFlag').create({
    TracedEntityId: userId,
    DebugLevelId: levelId,
    LogType: 'USER_DEBUG',
    StartDate: now.toISOString(),
    ExpirationDate: new Date(now.getTime() + 15 * 60_000).toISOString(),
  })) as { id?: string };
  return flag.id ?? null;
}

/** Newest debug log of the user since `since` (logs can take a moment to appear). */
async function newestLog(conn: Conn, userId: string, since: Date): Promise<string> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const q = await conn.query<{ Id: string }>(
      `SELECT Id FROM ApexLog WHERE LogUserId = '${userId}' AND StartTime >= ${soqlTime(since)} ORDER BY StartTime DESC LIMIT 1`,
    );
    const id = q.records[0]?.Id;
    if (id)
      return conn.request<string>(`/services/data/v${conn.version}/sobjects/ApexLog/${id}/Body`);
    await pause(1000);
  }
  return '';
}

/**
 * Apex Execute: runs anonymous Apex. With `captureLog` the debug log is read back and filtered
 * (default: the USER_DEBUG messages). A compile or run error fails the step, with the filtered
 * log in the step log. Output: `{ success, log }`.
 */
export const sfApexExecute: StepExecutor<SfApexExecuteStep> = {
  type: 'sf.apexExecute',
  schema,
  describe,
  async execute(step, ctx) {
    const { conn } = await ctx.api(step.connection);
    const code = ctx.text(step.code);
    let userId = '';
    let flagId: string | null = null;
    if (step.captureLog) {
      userId = (await conn.identity()).user_id;
      flagId = await traceUser(conn, userId);
    }
    try {
      const since = new Date(Date.now() - 5_000);
      const r = await conn.tooling.executeAnonymous(code);
      let log = '';
      if (step.captureLog) {
        log = filterLog(await newestLog(conn, userId, since), step.logFilter);
        if (log) ctx.log(log);
      }
      if (!r.compiled)
        throw new Error(
          `Apex compile error (line ${r.line}, column ${r.column}): ${r.compileProblem ?? ''}`,
        );
      if (!r.success)
        throw new Error(
          `Apex error: ${r.exceptionMessage ?? ''}\n${r.exceptionStackTrace ?? ''}`.trim(),
        );
      return { output: { success: true, log } };
    } finally {
      if (flagId)
        await conn.tooling
          .sobject('TraceFlag')
          .destroy(flagId)
          .catch(() => undefined);
    }
  },
};
