export function Monogram() {
  return (
    <svg width="30" height="28" viewBox="0 0 42 32" fill="currentColor" aria-hidden="true">
      <path d="M0 3H8L14 20L19 6H24L29 20L35 3H42L32 29H25L21 17L17 29H10Z" />
      <path
        d="M10 29L14 20L19 6L21 17L17 29ZM25 29L29 20L35 3H42L32 29Z"
        fill="var(--bar)"
        opacity=".29"
      />
    </svg>
  )
}

export function ClassicMark() {
  return (
    <svg className="monogram" viewBox="0 0 300 128" fill="none" aria-hidden="true">
      <defs>
        <pattern id="grid" width="12" height="12" patternUnits="userSpaceOnUse">
          <circle cx="6" cy="6" r=".8" fill="currentColor" />
        </pattern>
        <radialGradient id="fade">
          <stop stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id="f">
          <ellipse cx="150" cy="64" rx="150" ry="64" fill="url(#fade)" />
        </mask>
        <linearGradient id="steel" x1="0" x2=".85" y1="0" y2="1">
          <stop stopColor="var(--strong)" />
          <stop offset=".7" stopColor="var(--ink)" />
          <stop offset="1" stopColor="var(--muted)" />
        </linearGradient>
      </defs>
      <rect width="300" height="128" fill="url(#grid)" mask="url(#f)" opacity=".55" />
      <g transform="translate(104 23) scale(2.3)">
        <path
          d="M0 5H7.4L13 22.8L17.4 9H23L27.4 22.8L33 5H40L31 31H24L20 19L16 31H9Z"
          fill="url(#steel)"
        />
        <path
          d="M9 31L13 22.8L17.4 9L20 19L16 31Z M24 31L27.4 22.8L33 5H40L31 31Z"
          fill="var(--muted)"
          opacity=".45"
        />
      </g>
    </svg>
  )
}
