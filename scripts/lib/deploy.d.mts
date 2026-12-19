/** Files relative to fixtures/sf-dev-org/force-app/main/default → content. */
export type MetadataFiles = Record<string, string>;
export interface Variant {
  pre?: MetadataFiles;
  files: MetadataFiles;
  restore: MetadataFiles;
}
export const VARIANTS: Record<
  'move-field' | 'df-move-field' | 'rename-section' | 'relabel-field' | 'record-type' | 'lwc-dom',
  () => Variant
>;
export function deploy(files: MetadataFiles, label: string, alias?: string): void;
export function run(
  cmd: string,
  args: string[],
  opts?: Record<string, unknown>,
): { ok: boolean; out: string };
