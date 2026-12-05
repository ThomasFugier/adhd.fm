export function TowerMark({ size = 28, className }: { size?: number; className?: string }) {
  return <svg className={className} viewBox="0 0 32 32" width={size} height={size} fill="none" aria-hidden="true">
    <path d="M7.5 9.5a11 11 0 0 0 0 12m17-12a11 11 0 0 1 0 12m-13-9a6 6 0 0 0 0 6m9-6a6 6 0 0 1 0 6M16 14l-6 14h12l-6-14Zm-3.1 7 6.8 3.8M12 24.7l7-3.7" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    <circle cx="16" cy="12" r="1.8" fill="currentColor" />
  </svg>
}
