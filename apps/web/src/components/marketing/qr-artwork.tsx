/** Deliberately non-scannable artwork, never an admission credential. */
export function QrArtwork({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={'c-qr ' + className} aria-hidden="true">
      <path
        d="M5 5h27v27H5zM68 5h27v27H68zM5 68h27v27H5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="6"
      />
      <path d="M13 13h11v11H13zM76 13h11v11H76zM13 76h11v11H13z" fill="currentColor" />
      {Array.from({ length: 49 }, (_, i) => {
        const x = (i % 7) * 8 + 40;
        const y = Math.floor(i / 7) * 8 + 40;
        return (i * 7 + Math.floor(i / 7)) % 5 < 3 ? (
          <rect key={i} x={x} y={y} width="5" height="5" rx="1" fill="currentColor" />
        ) : null;
      })}
      <path
        d="M43 5v21h12V12h8M5 44h22v10H13M43 33h17M35 66v29"
        fill="none"
        stroke="currentColor"
        strokeWidth="5"
      />
    </svg>
  );
}
