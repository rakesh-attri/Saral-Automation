import { readFile, writeFile } from 'node:fs/promises';

/** A rectangle in screen pixels. */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Recorder split: the share of the screen width the browser takes while docked. */
export const DEFAULT_SPLIT = 0.68;
/** The Docked Recorder never gets narrower than this (the five sections need it). */
export const MIN_RECORDER_WIDTH = 380;
const MIN_BROWSER_WIDTH = 800;

function clampSplit(work: Rect, split: number): number {
  const lo = Math.min(0.9, MIN_BROWSER_WIDTH / work.width);
  const hi = Math.max(lo, 1 - MIN_RECORDER_WIDTH / work.width);
  return Math.min(hi, Math.max(lo, Number.isFinite(split) ? split : DEFAULT_SPLIT));
}

/** Browser on the left, Recorder window on the right, side by side over the work area. */
export function dockLayout(work: Rect, split = DEFAULT_SPLIT): { browser: Rect; recorder: Rect } {
  const s = clampSplit(work, split);
  const bw = Math.round(work.width * s);
  return {
    browser: { x: work.x, y: work.y, width: bw, height: work.height },
    recorder: { x: work.x + bw, y: work.y, width: work.width - bw, height: work.height },
  };
}

/** The split a user's resize of the Recorder window means (its left edge over the work area). */
export function splitOf(work: Rect, recorder: Rect): number {
  return clampSplit(work, (recorder.x - work.x) / work.width);
}

/** What the dock needs from an Electron BrowserWindow (a fake in tests). */
export interface DockWindow {
  getBounds(): Rect;
  setBounds(r: Rect): void;
  /** `close` passes an event whose `preventDefault` keeps the window open. */
  on(
    event: 'resize' | 'move' | 'closed' | 'close',
    cb: (e: { preventDefault(): void }) => void,
  ): unknown;
  close(): void;
  focus(): void;
  isDestroyed(): boolean;
}

export interface RecorderDockDeps {
  /** Work area of the display Studio is on. */
  workArea(): Rect;
  createWindow(bounds: Rect): DockWindow;
  /** `userData/ui-settings.json`. */
  settingsFile: string;
  /** The user moved the split: move the Recorder's browser to these bounds. */
  onBrowserBounds(b: Rect): void;
  /** The Docked Recorder window closed (by the user or by `close`). */
  onClosed(): void;
  /**
   * The user closes the window (title-bar X, Alt+F4): unsaved changes → Save / Discard / Cancel.
   * Resolves false to keep the window open. Not asked when `close` closes it (Finish, the
   * Recorder's browser went away).
   */
  confirmClose?(): Promise<boolean>;
}

export interface UiSettings {
  recorderSplit?: number;
}

export async function readUiSettings(file: string): Promise<UiSettings> {
  try {
    const v = JSON.parse(await readFile(file, 'utf8')) as unknown;
    return v && typeof v === 'object' ? (v as UiSettings) : {};
  } catch {
    return {};
  }
}

/** The Docked Recorder window: at most one, placed by the saved Recorder split. */
export function createRecorderDock(deps: RecorderDockDeps) {
  let win: DockWindow | null = null;
  /** Windows `close` closes (no unsaved-changes question). */
  const closing = new WeakSet<DockWindow>();
  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  const saveSplit = async (split: number) => {
    const cur = await readUiSettings(deps.settingsFile);
    await writeFile(deps.settingsFile, JSON.stringify({ ...cur, recorderSplit: split }, null, 2));
  };

  return {
    /** Where the browser and the Recorder window go with the saved split. */
    async layout(): Promise<{ browser: Rect; recorder: Rect; split: number }> {
      const work = deps.workArea();
      const split = clampSplit(
        work,
        (await readUiSettings(deps.settingsFile)).recorderSplit ?? DEFAULT_SPLIT,
      );
      return { ...dockLayout(work, split), split };
    },

    /** Opens (or brings forward) the Docked Recorder window. */
    async open(): Promise<{ browser: Rect; recorder: Rect }> {
      const l = await this.layout();
      if (win && !win.isDestroyed()) {
        win.setBounds(l.recorder);
        win.focus();
        return l;
      }
      const w = deps.createWindow(l.recorder);
      win = w;
      // Debounced: Electron fires resize / move many times while the edge is dragged.
      let moveTimer: ReturnType<typeof setTimeout> | null = null;
      const onUserResize = () => {
        if (moveTimer) clearTimeout(moveTimer);
        moveTimer = setTimeout(() => {
          if (w.isDestroyed()) return;
          const work = deps.workArea();
          const split = splitOf(work, w.getBounds());
          deps.onBrowserBounds(dockLayout(work, split).browser);
          if (saveTimer) clearTimeout(saveTimer);
          saveTimer = setTimeout(() => void saveSplit(split).catch(() => undefined), 100);
        }, 200);
      };
      w.on('resize', onUserResize);
      w.on('move', onUserResize);
      let confirmed = false;
      w.on('close', (e) => {
        if (confirmed || closing.has(w) || !deps.confirmClose) return;
        e.preventDefault();
        void deps.confirmClose().then(
          (ok) => {
            if (!ok || w.isDestroyed()) return;
            confirmed = true;
            w.close();
          },
          () => undefined,
        );
      });
      w.on('closed', () => {
        if (win === w) win = null;
        deps.onClosed();
      });
      return l;
    },

    close(): void {
      if (win && !win.isDestroyed()) {
        closing.add(win);
        win.close();
      }
      win = null;
    },

    isOpen(): boolean {
      return !!win && !win.isDestroyed();
    },
  };
}

export type RecorderDock = ReturnType<typeof createRecorderDock>;
