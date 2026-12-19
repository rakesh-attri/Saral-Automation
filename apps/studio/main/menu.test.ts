import { describe, expect, it, vi } from 'vitest';
import { appMenuTemplate, HELP_ITEMS } from './menu';

describe('appMenuTemplate', () => {
  it('has a Help menu whose items send their action', () => {
    const onHelp = vi.fn();
    const menu = appMenuTemplate('win32', onHelp);
    expect(menu.map((m) => m.role)).toEqual([
      'fileMenu',
      'editMenu',
      'viewMenu',
      'windowMenu',
      'help',
    ]);
    const help = menu.at(-1)?.submenu as { label?: string; click?: () => void }[];
    const items = help.filter((i) => i.label);
    expect(items.map((i) => i.label)).toEqual(HELP_ITEMS.map((i) => i.label));
    items[2]?.click?.();
    expect(onHelp).toHaveBeenCalledWith('shortcuts');
  });

  it('starts with the app menu on macOS', () => {
    expect(appMenuTemplate('darwin', () => undefined)[0]?.role).toBe('appMenu');
  });
});
