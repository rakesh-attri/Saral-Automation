import type { MenuItemConstructorOptions } from 'electron';
import type { HelpAction } from '../shared/ipc';

/** Native Help menu items, in order (the in-app Help menu has the same ones). */
export const HELP_ITEMS: readonly { action: HelpAction; label: string }[] = [
  { action: 'quickStart', label: 'Quick start' },
  { action: 'setupGuide', label: 'Setup guide…' },
  { action: 'shortcuts', label: 'Keyboard shortcuts' },
  { action: 'whatsNew', label: "What's new" },
  { action: 'reportProblem', label: 'Report a problem…' },
];

/**
 * The application menu (M12a-4): the standard File / Edit / View / Window menus from roles, and a
 * Help menu whose items reach the Studio window as `help:event`.
 */
export function appMenuTemplate(
  platform: NodeJS.Platform,
  onHelp: (action: HelpAction) => void,
): MenuItemConstructorOptions[] {
  return [
    ...(platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    { role: 'fileMenu' },
    { role: 'editMenu' },
    { role: 'viewMenu' },
    { role: 'windowMenu' },
    {
      role: 'help',
      submenu: HELP_ITEMS.flatMap((i): MenuItemConstructorOptions[] => [
        ...(i.action === 'reportProblem' ? [{ type: 'separator' as const }] : []),
        { label: i.label, click: () => onHelp(i.action) },
      ]),
    },
  ];
}
