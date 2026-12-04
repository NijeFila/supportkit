/** A few drawn icons in one stroke weight; status never relies on colour alone. */
const base = {
  width: 18,
  height: 18,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  'stroke-width': 2,
  'stroke-linecap': 'round',
  'stroke-linejoin': 'round',
  'aria-hidden': 'true',
} as const;

export function SeverityIcon({ severity }: { severity: 'critical' | 'warning' | 'info' }) {
  if (severity === 'critical') {
    return (
      <svg {...base} class="icon icon-critical">
        <path d="M7.9 2.5h8.2l5.4 5.4v8.2l-5.4 5.4H7.9l-5.4-5.4V7.9z" />
        <path d="M12 7.5v5.5M12 16.5h.01" />
      </svg>
    );
  }
  if (severity === 'warning') {
    return (
      <svg {...base} class="icon icon-warning">
        <path d="M10.3 3.9 2.4 17.6A2 2 0 0 0 4.1 20.6h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
        <path d="M12 9v4.5M12 17h.01" />
      </svg>
    );
  }
  return (
    <svg {...base} class="icon icon-info">
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 11v5.5M12 7.5h.01" />
    </svg>
  );
}

export function Icon({
  name,
}: {
  name:
    | 'files'
    | 'logs'
    | 'errors'
    | 'crawlers'
    | 'network'
    | 'report'
    | 'shield'
    | 'sun'
    | 'moon'
    | 'x'
    | 'upload'
    | 'copy'
    | 'download';
}) {
  const paths: Record<string, preact.JSX.Element> = {
    files: (
      <>
        <path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" />
        <path d="M14 3v6h6" />
      </>
    ),
    logs: (
      <>
        <path d="M4 6h16M4 12h16M4 18h10" />
      </>
    ),
    errors: (
      <>
        <path d="M12 3 2.5 20h19z" />
        <path d="M12 10v4M12 17h.01" />
      </>
    ),
    crawlers: (
      <>
        <circle cx="11" cy="11" r="6.5" />
        <path d="m20.5 20.5-4.8-4.8" />
      </>
    ),
    network: (
      <>
        <path d="M4 6h7M8 12h9M6 18h12" />
      </>
    ),
    report: (
      <>
        <path d="M7 3h7l5 5v13H7z" />
        <path d="M14 3v5h5M10 13h6M10 17h6" />
      </>
    ),
    shield: (
      <>
        <path d="M12 3 4.5 6v6c0 4.4 3.2 8 7.5 9 4.3-1 7.5-4.6 7.5-9V6z" />
        <path d="m9 12 2 2 4-4" />
      </>
    ),
    sun: (
      <>
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </>
    ),
    moon: <path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z" />,
    x: <path d="M6 6l12 12M18 6 6 18" />,
    upload: (
      <>
        <path d="M12 16V4M7 9l5-5 5 5" />
        <path d="M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3" />
      </>
    ),
    copy: (
      <>
        <rect x="9" y="9" width="11" height="11" rx="2" />
        <path d="M5 15V5a2 2 0 0 1 2-2h8" />
      </>
    ),
    download: (
      <>
        <path d="M12 4v12M7 11l5 5 5-5" />
        <path d="M4 20h16" />
      </>
    ),
  };
  return (
    <svg {...base} class="icon">
      {paths[name]}
    </svg>
  );
}
