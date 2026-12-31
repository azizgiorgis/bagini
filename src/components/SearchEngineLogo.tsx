import { resolveSearchEngineBrand, type SearchEngineEntry } from '../lib/search-engine-ui';

export function SearchEngineLogo({
  engine,
  className = '',
  title,
}: {
  engine: Pick<SearchEngineEntry, 'id' | 'name' | 'template'>;
  className?: string;
  title?: string;
}) {
  const brand = resolveSearchEngineBrand(engine);
  const label = title || engine.name;

  if (brand === 'google') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <path fill="#4285F4" d="M21.8 12.23c0-.72-.06-1.41-.18-2.08H12v3.94h5.5a4.7 4.7 0 0 1-2.04 3.08v2.56h3.3c1.93-1.78 3.04-4.4 3.04-7.5Z" />
          <path fill="#34A853" d="M12 22c2.76 0 5.07-.91 6.76-2.47l-3.3-2.56c-.91.61-2.08.97-3.46.97-2.66 0-4.91-1.8-5.72-4.21H2.87v2.64A10.22 10.22 0 0 0 12 22Z" />
          <path fill="#FBBC05" d="M6.28 13.73a6.13 6.13 0 0 1 0-3.46V7.63H2.87a10.22 10.22 0 0 0 0 8.74l3.41-2.64Z" />
          <path fill="#EA4335" d="M12 6.06c1.5 0 2.85.52 3.91 1.53l2.93-2.93C17.06 2.99 14.76 2 12 2A10.22 10.22 0 0 0 2.87 7.63l3.41 2.64c.81-2.41 3.06-4.21 5.72-4.21Z" />
        </svg>
      </span>
    );
  }

  if (brand === 'yandex') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <circle cx="12" cy="12" r="10.5" fill="#FC3F1D" />
          <path fill="#FFFFFF" d="M13.34 18.2h-2.4v-4.74L6.9 6.3h2.66l2.63 4.87L14.84 6.3h2.52l-4.02 7.16v4.74Z" />
        </svg>
      </span>
    );
  }

  if (brand === 'duckduckgo') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <circle cx="12" cy="12" r="10.5" fill="#DE5833" />
          <path fill="#FFFFFF" d="M12.2 5.4c-2.65 0-4.45 1.88-4.45 4.45 0 1.38.3 4.1.68 6.55h7.18c.15-1.15.27-2.65.27-4.02 0-3.95-1.15-6.98-3.68-6.98Z" />
          <circle cx="10.5" cy="9.7" r="1.05" fill="#22252D" />
          <circle cx="13.9" cy="9.7" r="1.05" fill="#22252D" />
          <path fill="#F4B400" d="M11.6 11.45c1.55-.15 4.75.15 5.4 1.15.5.75-.4 1.65-2.1 1.8-1.45.12-2.95-.25-3.65-.8-.55-.42-.48-2.06.35-2.15Z" />
          <path fill="#45B049" d="m9.4 15.8 2.6 1.25 2.6-1.25v2.45L12 17l-2.6 1.25V15.8Z" />
        </svg>
      </span>
    );
  }

  if (brand === 'brave') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <path fill="#FB542B" d="M12 2.4 5.2 5.1 4.1 8.8l1.6 6.8L12 21.6l6.3-6 1.6-6.8-1.1-3.7L12 2.4Z" />
          <path fill="#FFFFFF" d="M12 6.2 8.2 8.3l1.2 2.5-1.3 2.5 3.9 4.5 3.9-4.5-1.3-2.5 1.2-2.5L12 6.2Z" />
          <path fill="#FB542B" d="m10.1 10.6 1.9 1.1 1.9-1.1-.6 2.1-1.3.9-1.3-.9-.6-2.1Z" />
        </svg>
      </span>
    );
  }

  if (brand === 'startpage') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <circle cx="12" cy="12" r="10.5" fill="#6573FF" />
          <circle cx="11.2" cy="11" r="4.3" fill="none" stroke="#FFFFFF" strokeWidth="2.3" />
          <path stroke="#FFFFFF" strokeWidth="2.3" strokeLinecap="round" d="m14.6 14.4 3.2 3.2" />
        </svg>
      </span>
    );
  }

  if (brand === 'bing') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <path fill="#008373" d="M6.2 3.5v14.8l4.1 2.2 7.5-4.3v-4.2l-5.7-2-1.4 3.4 3.1 1.1-3.5 2V5.8L6.2 3.5Z" />
        </svg>
      </span>
    );
  }

  if (brand === 'ecosia') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <circle cx="12" cy="12" r="10.5" fill="#36A94B" />
          <path fill="#FFFFFF" d="M16.8 7.5c-4.5.2-7.8 2.4-8.8 6.4-.3 1.1-.1 2.1.5 2.7.7.6 1.8.8 2.9.4 3.7-1.1 5.6-4.4 5.4-9.5Z" />
          <path stroke="#36A94B" strokeWidth="1.5" strokeLinecap="round" d="M8.5 16.5c1.7-2 3.7-3.7 6.3-5.2" />
        </svg>
      </span>
    );
  }

  if (brand === 'qwant') {
    return (
      <span className={`address-engine-logo ${className}`.trim()} title={label} aria-hidden="true">
        <svg viewBox="0 0 24 24" role="presentation">
          <circle cx="12" cy="12" r="10.5" fill="#5C97FF" />
          <circle cx="11.6" cy="11.5" r="4.6" fill="none" stroke="#FFFFFF" strokeWidth="2.4" />
          <path stroke="#FFFFFF" strokeWidth="2.4" strokeLinecap="round" d="m14.8 14.8 2.8 2.8" />
        </svg>
      </span>
    );
  }

  const initial = (engine.name.trim()[0] || 'S').toLocaleUpperCase('tr');
  return (
    <span className={`address-engine-logo address-engine-monogram ${className}`.trim()} title={label} aria-hidden="true">
      {initial}
    </span>
  );
}
