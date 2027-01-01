/** 绘制控制台操作图标。 */
export default function Icon({ type }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      {type === 'run' ? (
        <path d="m8 5 11 7-11 7z" />
      ) : type === 'stop' ? (
        <rect x="6" y="6" width="12" height="12" rx="1" />
      ) : type === 'close' ? (
        <path d="m6 6 12 12M18 6 6 18" />
      ) : type === 'clear' ? (
        <>
          <path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13" />
          <path d="M10 10v7m4-7v7" />
        </>
      ) : type === 'copy' ? (
        <>
          <rect x="8" y="8" width="12" height="12" rx="2" />
          <path d="M16 8V4H4v12h4" />
        </>
      ) : type === 'send' ? (
        <>
          <path d="m22 2-7 20-4-9-9-4Z" />
          <path d="M22 2 11 13" />
        </>
      ) : type === 'runtime' ? (
        <>
          <path d="M4 7h9m4 0h3M4 17h3m4 0h9" />
          <circle cx="15" cy="7" r="2" />
          <circle cx="9" cy="17" r="2" />
        </>
      ) : type === 'terminal' ? (
        <path d="m5 7 5 5-5 5M13 17h6" />
      ) : (
        <>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <path d="M7 9h10M7 13h8" />
        </>
      )}
    </svg>
  );
}
