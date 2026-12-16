import type { SecretStore } from '@saral/metadata';
import type { Notify } from '@saral/model';
import type { RunReport } from '@saral/engine';
import { summarize } from '@saral/reporter';

/** Why a test failed: its own error, else the deepest failed step's error. */
export function failReason(t: RunReport['tests'][number]): string {
  if (t.error) return t.error.message;
  const all = (steps: typeof t.steps): typeof t.steps =>
    steps.flatMap((s) => [s, ...all(s.children)]);
  const failed = all(t.steps).filter((s) => s.status === 'failed' && s.error);
  return failed.at(-1)?.error?.message ?? 'failed';
}

/** Plain-text summary of a run (Slack message, email body, CLI output). */
/** A test that passed only after a retry (attempts > 1). */
export const isFlaky = (x: { status: string; attempts?: number }): boolean =>
  x.status === 'passed' && (x.attempts ?? 1) > 1;

export function summaryText(r: RunReport, links: Partial<Record<string, string>> = {}): string {
  const t = r.totals;
  const lines = [
    `${r.status === 'passed' ? 'PASSED' : r.status === 'stopped' ? 'STOPPED' : 'FAILED'} · ${r.title}`,
    `${t.tests} tests · ${t.passed} passed${flakyCount(r) ? ` (${flakyCount(r)} flaky)` : ''} · ${t.failed} failed · ${t.notRun} not run · ${(r.durationMs / 1000).toFixed(0)} s`,
    `Environment ${r.environment ?? '(none)'} · ${r.browser}${r.headless ? ' headless' : ''}${r.workers && r.workers > 1 ? ` · ${r.workers} workers` : ''}`,
  ];
  if (r.cycles && r.cycles.length > 1)
    lines.push(
      `Test cycles: ${r.cycles.map((c) => `${c.totals.passed}/${c.totals.tests}`).join(' → ')}`,
    );
  const failed = r.tests.filter((x) => x.status === 'failed' && (x.phase ?? 'test') === 'test');
  if (failed.length)
    lines.push(
      'Failed:',
      ...failed.slice(0, 15).map((x) => `• ${x.instance ?? x.name}: ${failReason(x)}`),
    );
  const flaky = r.tests.filter(isFlaky);
  if (flaky.length)
    lines.push(
      'Flaky (passed on retry):',
      ...flaky.slice(0, 15).map((x) => `• ${x.instance ?? x.name} (${x.attempts} attempts)`),
    );
  const breaches = r.tests.filter((x) => x.sla?.breached);
  if (breaches.length)
    lines.push(`SLA breaches: ${breaches.map((x) => x.instance ?? x.name).join(', ')}`);
  const owners = summarize(r).filter((g) => g.by === 'owner' && g.failed);
  if (owners.length)
    lines.push(`Owners with failures: ${owners.map((g) => `${g.key} (${g.failed})`).join(', ')}`);
  for (const [k, v] of Object.entries(links)) if (v) lines.push(`${k}: ${v}`);
  return lines.join('\n');
}

const flakyCount = (r: RunReport): number => r.tests.filter(isFlaky).length;

export interface NotifyDeps {
  fetch?: typeof fetch;
  sendMail?: (opts: {
    host: string;
    port: number;
    user?: string | undefined;
    pass?: string | undefined;
    from: string;
    to: string[];
    subject: string;
    text: string;
  }) => Promise<void>;
}

async function smtpSend(opts: Parameters<NonNullable<NotifyDeps['sendMail']>>[0]): Promise<void> {
  const nodemailer = await import('nodemailer');
  const transport = nodemailer.createTransport({
    host: opts.host,
    port: opts.port,
    secure: opts.port === 465,
    ...(opts.user ? { auth: { user: opts.user, pass: opts.pass ?? '' } } : {}),
  });
  await transport.sendMail({
    from: opts.from,
    to: opts.to,
    subject: opts.subject,
    text: opts.text,
  });
}

/**
 * Sends the plan's Notifications: a Slack incoming webhook (URL from secret ref
 * `<webhookRef>` key `webhook_url`) and/or an SMTP email. Returns what was sent; failures are
 * reported, never thrown (a notification never fails the run).
 */
export async function sendNotifications(
  report: RunReport,
  notify: Notify | undefined,
  secrets: SecretStore,
  deps: NotifyDeps = {},
  links: Partial<Record<string, string>> = {},
): Promise<string[]> {
  if (!notify) return [];
  if (notify.when === 'failed' && report.status === 'passed') return [];
  const out: string[] = [];
  const text = summaryText(report, links);
  if (notify.slack) {
    try {
      const url = await secrets.get(notify.slack.webhookRef, 'webhook_url');
      if (!url) throw new Error(`no webhook URL in secret ${notify.slack.webhookRef}:webhook_url`);
      const res = await (deps.fetch ?? fetch)(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      out.push('slack: sent');
    } catch (e) {
      out.push(`slack: failed (${(e as Error).message})`);
    }
  }
  if (notify.email) {
    const m = notify.email;
    try {
      const user = m.smtpRef
        ? ((await secrets.get(m.smtpRef, 'username')) ?? undefined)
        : undefined;
      const pass = m.smtpRef
        ? ((await secrets.get(m.smtpRef, 'password')) ?? undefined)
        : undefined;
      await (deps.sendMail ?? smtpSend)({
        host: m.host,
        port: m.port,
        user,
        pass,
        from: m.from ?? user ?? 'saral@localhost',
        to: m.to,
        subject: `[SaralAutomation] ${report.status.toUpperCase()} · ${report.title}`,
        text,
      });
      out.push(`email: sent to ${m.to.length}`);
    } catch (e) {
      out.push(`email: failed (${(e as Error).message})`);
    }
  }
  return out;
}
