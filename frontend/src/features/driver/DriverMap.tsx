/**
 * Stylised city map from the design (Illustration/Map): blocks, roads, parks and the route
 * restaurant -> driver -> customer. A static illustration made from tokens: no map library, no tiles.
 */
export function DriverMap({ className }: { className?: string }) {
  return (
    <svg
      className={['fs-driver-map', className].filter(Boolean).join(' ')}
      viewBox="0 0 390 420"
      preserveAspectRatio="xMidYMin slice"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="fs-driver-map__block" width="390" height="420" />
      <rect className="fs-driver-map__park" x="215" y="62" width="82" height="76" rx="8" />
      <rect className="fs-driver-map__park" x="96" y="262" width="82" height="84" rx="8" />
      {[18, 120, 212, 318].map((x) => (
        <rect key={`v${x}`} className="fs-driver-map__road" x={x} y="0" width="22" height="420" />
      ))}
      {[48, 176, 296].map((y) => (
        <rect key={`h${y}`} className="fs-driver-map__road" x="0" y={y} width="390" height="22" />
      ))}
      <polyline
        className="fs-driver-map__route"
        points="120,150 200,150 200,252 312,252 312,330"
        fill="none"
      />
      <circle className="fs-driver-map__halo" cx="255" cy="252" r="22" />
      <circle className="fs-driver-map__me" cx="255" cy="252" r="8" />
      <circle className="fs-driver-map__end" cx="312" cy="330" r="14" />
      <circle className="fs-driver-map__end-dot" cx="312" cy="330" r="5" />
      <path
        className="fs-driver-map__pin"
        d="M120 112c-12 0-22 9-22 22 0 16 22 40 22 40s22-24 22-40c0-13-10-22-22-22z"
      />
      <circle className="fs-driver-map__pin-dot" cx="120" cy="134" r="7" />
    </svg>
  )
}
