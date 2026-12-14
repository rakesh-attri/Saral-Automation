/**
 * The SaralAutomation logo mark: a saffron ledger line ending in a play chevron, on an indigo
 * tile. Our own drawing; the same paths are in apps/studio/resources/logo.svg.
 */
export function LogoMark({ size = 24, title }: { size?: number; title?: string }) {
  return (
    <svg
      className="logo-mark"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      <rect width="32" height="32" rx="7" fill="var(--saral-logo-tile, #2e3470)" />
      <path
        d="M7 24.5h12.5a3.5 3.5 0 0 0 0-7h-7a3.5 3.5 0 0 1 0-7H19"
        fill="none"
        stroke="var(--saral-logo-line, #e08a1e)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <path d="M21 6.5l5 4-5 4z" fill="var(--saral-logo-line, #e08a1e)" />
    </svg>
  );
}
