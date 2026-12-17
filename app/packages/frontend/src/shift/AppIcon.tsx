/** アプリのアイコン（ブラウンの角丸にミントブルーのカップ）。public/icon.svg と同じ形。 */
export function AppIcon({ className = 'h-10 w-10' }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={`shrink-0 ${className}`} aria-hidden>
      <rect width="64" height="64" rx="16" fill="#6b4430" />
      <g transform="translate(-1.5 1.5)">
        <path d="M16 24h26v13a11 11 0 0 1-11 11h-4a11 11 0 0 1-11-11z" fill="#7fd3dc" />
        <path d="M42 28h3a6 6 0 0 1 0 12h-3.5" fill="none" stroke="#7fd3dc" strokeWidth="4" strokeLinecap="round" />
        <path d="M24 13v5M32 11v7" stroke="#7fd3dc" strokeWidth="3.5" strokeLinecap="round" />
      </g>
    </svg>
  );
}
