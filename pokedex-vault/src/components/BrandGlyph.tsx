export function BrandGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.8 7.3c3.2-.5 6.4.2 9.2 2.3v16.2c-2.8-2.1-6-2.8-9.2-2.3V7.3Z"
        fill="currentColor"
        opacity="0.96"
      />
      <path
        d="M27.2 7.3c-3.2-.5-6.4.2-9.2 2.3v16.2c2.8-2.1 6-2.8 9.2-2.3V7.3Z"
        fill="currentColor"
        opacity="0.68"
      />
      <circle cx="16" cy="14.2" r="3.2" fill="#CB5D46" />
      <path d="M13 14.2h6" stroke="#1F2A30" strokeWidth="1.3" strokeLinecap="round" />
      <circle cx="16" cy="14.2" r="1" fill="#FFF7E8" />
    </svg>
  );
}
