/**
 * Keyboard shortcuts shown in Help → Keyboard shortcuts (M12a-4). Each entry names the source
 * file that handles it and the key test (`check`) found there, so `shortcuts.test.ts` fails
 * when a binding changes without this list.
 */
export interface Shortcut {
  keys: string;
  does: string;
  /** Source file (under `renderer/src/`, or `packages/recorder/src/` with `recorder:`). */
  source: string;
  /** Text that must appear in the source file. */
  check: string;
}

export interface ShortcutGroup {
  title: string;
  items: Shortcut[];
}

const TV = 'components/TestViewer.tsx';

export const SHORTCUTS: ShortcutGroup[] = [
  {
    title: 'Step tree',
    items: [
      { keys: 'Ctrl+S', does: 'Save the test', source: TV, check: "k === 's'" },
      { keys: 'Ctrl+Z', does: 'Undo', source: TV, check: "k === 'z'" },
      { keys: 'Ctrl+Y or Ctrl+Shift+Z', does: 'Redo', source: TV, check: "k === 'y'" },
      { keys: 'Ctrl+A', does: 'Select all steps', source: TV, check: "k === 'a'" },
      {
        keys: 'Ctrl+click',
        does: 'Add a step to the selection',
        source: 'components/StepTree.tsx',
        check: 'e.ctrlKey || e.metaKey',
      },
      { keys: 'Ctrl+D', does: 'Clone the selected steps', source: TV, check: "k === 'd'" },
      {
        keys: 'Ctrl+/',
        does: 'Disable or enable the selected steps',
        source: TV,
        check: "k === '/'",
      },
      { keys: 'Ctrl+G', does: 'Group the selected steps', source: TV, check: "k === 'g'" },
      { keys: 'Ctrl+Shift+G', does: 'Ungroup', source: TV, check: 'actions.ungroup' },
      { keys: 'Ctrl+Shift+E', does: 'Edit the step as YAML', source: TV, check: "k === 'e'" },
      {
        keys: 'Ctrl+Shift+] / [',
        does: 'Expand all / collapse all',
        source: TV,
        check: 'BracketRight',
      },
      {
        keys: 'Delete',
        does: 'Delete the selected steps',
        source: TV,
        check: "e.key === 'Delete'",
      },
      { keys: 'F2', does: 'Rename the step', source: TV, check: "e.key === 'F2'" },
      { keys: 'Enter or F4', does: 'Edit the step', source: TV, check: "e.key === 'F4'" },
      {
        keys: 'Insert',
        does: 'Add a step after the selected one (Step Library)',
        source: TV,
        check: "e.key === 'Insert'",
      },
      { keys: 'Alt+↑ / Alt+↓', does: 'Move the step up / down', source: TV, check: 'moveBy(' },
      { keys: '↑ / ↓', does: 'Previous / next step', source: TV, check: 'focusBy(' },
      {
        keys: '← / →',
        does: 'Collapse / expand a group',
        source: TV,
        check: "e.key === 'ArrowLeft'",
      },
      { keys: 'Esc', does: 'Clear the selection', source: TV, check: "e.key === 'Escape'" },
    ],
  },
  {
    title: 'Dialogs and menus',
    items: [
      {
        keys: '↑ / ↓, Enter',
        does: 'Pick a step type in the Step Library',
        source: 'components/StepPalette.tsx',
        check: "e.key === 'Enter'",
      },
      {
        keys: 'Ctrl+Enter',
        does: 'Apply the YAML of a step',
        source: 'components/StepYamlEditor.tsx',
        check: "e.key === 'Enter' && (e.ctrlKey || e.metaKey)",
      },
      {
        keys: 'Esc',
        does: 'Close a dialog, menu or popover',
        source: 'components/recorder/RecorderMenu.tsx',
        check: "e.key === 'Escape'",
      },
      {
        keys: 'Ctrl+click a test',
        does: 'Pick a test in the project explorer (Call Test)',
        source: 'components/ProjectExplorer.tsx',
        check: 'e.ctrlKey || e.metaKey',
      },
    ],
  },
  {
    title: 'Saral Recorder',
    items: [
      {
        keys: 'Enter',
        does: 'Save & Run the step in the Quick add popover',
        source: 'recorder:inject.ts',
        check: "e.key === 'Enter'",
      },
      {
        keys: 'Esc',
        does: 'Close the Quick add popover',
        source: 'recorder:inject.ts',
        check: 'Escape',
      },
      {
        keys: '↑ / ↓ on the grip',
        does: 'Make the step tree shorter / taller',
        source: 'recorder/RecorderApp.tsx',
        check: 'resizeTree(treeH - step)',
      },
    ],
  },
];
