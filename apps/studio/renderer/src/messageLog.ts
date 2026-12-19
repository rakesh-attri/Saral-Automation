import { plainMessage } from './plainMessage';
import type { AppInfo } from '../../shared/ipc';

/**
 * The last status and error lines Studio showed this session, for Report a problem (M12a-4).
 * Kept in memory only. Lines are cut to one plain line; paths and e-mail addresses are masked
 * when the report is built.
 */
const MAX = 20;
const lines: { at: string; error: boolean; text: string }[] = [];

export function logMessage(text: string, error = false): void {
  lines.push({ at: new Date().toISOString().slice(11, 19), error, text: plainMessage(text, 300) });
  if (lines.length > MAX) lines.splice(0, lines.length - MAX);
}

export const recentMessages = () => [...lines];

/** Masks file paths, e-mail addresses (user names) and Salesforce ids/tokens in a line. */
export function scrub(text: string): string {
  return text
    .replace(/00D\w{12,15}![\w.]+/g, '***')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '<user>')
    .replace(/([A-Za-z]:)?([\\/][^\\/\s:'"`]+){2,}[\\/]?/g, '<path>');
}

/** Report a problem: the issue body (app, OS, project name, recent messages). */
export function reportBody(
  info: AppInfo | null,
  project: string | null,
  messages = recentMessages(),
  what = '',
): string {
  const parts = [
    '### What happened',
    what.trim() || '(Describe what you did and what you expected.)',
    '',
    '### Studio',
    info
      ? `- Version ${info.version} · ${info.platform} · Electron ${info.versions.electron} · Chrome ${info.versions.chrome}`
      : '- Version unknown',
    `- Project: ${project ? scrub(project) : '(none open)'}`,
    '',
    '### Recent messages',
    messages.length
      ? messages.map((m) => `- ${m.at} ${m.error ? '✗' : '·'} ${scrub(m.text)}`).join('\n')
      : '- (none)',
  ];
  return parts.join('\n');
}
