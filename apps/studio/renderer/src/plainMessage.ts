/**
 * One readable line for the status line: drops stack frames (`at fn (file:1:2)`, inline or on
 * their own lines) and caps the length. The full text stays in the tooltip and Status history
 * (M12a-3).
 */
export function plainMessage(text: string, max = 240): string {
  const firstLines = text
    .split(/\r?\n/)
    .filter((l) => !/^\s*at\s/.test(l))
    .join(' ');
  const noStack = firstLines.replace(/\s+at\s+[\w$.<>[\]]+\s+\([^)]*\)[\s\S]*$/, '');
  const one = noStack.replace(/\s+/g, ' ').trim();
  return one.length > max ? `${one.slice(0, max - 1).trimEnd()}…` : one;
}

/** An IPC error's own message, without Electron's "Error invoking remote method …" prefix. */
export const errText = (e: unknown): string =>
  String((e as Error)?.message ?? e).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );
