/** 按操作名绘制导航图标，按钮负责提供无障碍名称。 */
export function ExplorerIcon({ name }) {
  const paths = {
    up: 'M12 19V5m-7 7 7-7 7 7',
    refresh: 'M20 4v6h-6M20 10a8 8 0 1 0-1 7',
    folder: 'M3 5h6l2 2h10v13H3Z',
    search: 'm21 21-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
    close: 'm6 6 12 12M6 18 18 6',
    previous: 'M12 20V4m-7 7 7-7 7 7',
    next: 'M12 4v16m-7-7 7 7 7-7',
    back: 'M19 12H5m7-7-7 7 7 7',
    forward: 'M5 12h14m-7-7 7 7-7 7',
    expand: 'M8 4h12v12H8ZM4 8v12h12M11 10h6m-3-3v6',
    collapse: 'M8 4h12v12H8ZM4 8v12h12M11 10h6',
  };
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
