/**
 * Studio icons. All come from Lucide (ISC licence) through this one name map, so the choice of
 * glyph for a concept lives in one place. Icons are decorative (`aria-hidden`); the control
 * that holds one keeps its own text or aria-label.
 */
import {
  Bug,
  Clock,
  Crosshair,
  FilePlus,
  History,
  ListTree,
  Monitor,
  Moon,
  MousePointerClick,
  Play,
  ScanSearch,
  SlidersHorizontal,
  Sun,
  X,
  type LucideIcon,
} from 'lucide-react';

const ICONS = {
  newTest: FilePlus,
  run: Play,
  debug: Bug,
  runs: History,
  record: Crosshair,
  close: X,
  elementTree: ListTree,
  elementInfo: ScanSearch,
  action: MousePointerClick,
  waits: Clock,
  options: SlidersHorizontal,
  themeLight: Sun,
  themeDark: Moon,
  themeSystem: Monitor,
} satisfies Record<string, LucideIcon>;

export type IconName = keyof typeof ICONS;

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  const Glyph = ICONS[name];
  return (
    <Glyph className="icon" size={size} strokeWidth={1.75} aria-hidden="true" focusable="false" />
  );
}

/** Icon for each Saral Recorder section, by section id. */
export const SECTION_ICONS = {
  location: 'elementTree',
  element: 'elementInfo',
  action: 'action',
  timing: 'waits',
  behaviour: 'options',
} as const satisfies Record<string, IconName>;
