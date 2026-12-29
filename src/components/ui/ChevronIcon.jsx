/**
 * 面包屑同款的圆角箭头。
 *
 * 传入 expanded 时用与编辑器折叠按钮一致的 SVG，切换时保留同一个节点。
 * 面包屑等静态方向图标不传 expanded。
 *
 * @param {{ className?: string, expanded?: boolean, style?: import('react').CSSProperties }} props
 * @returns {JSX.Element} 箭头图标
 */
export default function ChevronIcon({ className, style, expanded }) {
  if (expanded != null) {
    return (
      <svg
        className={className}
        style={style}
        data-moki-expanded={expanded}
        viewBox="0 0 16 16"
        width="1em"
        height="1em"
        aria-hidden="true"
        focusable="false"
      >
        <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor"
          strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg
      className={className}
      viewBox="0 0 1024 1024"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      style={style}
    >
      <path
        d="M704 514.368a52.864 52.864 0 0 1-15.808 37.888L415.872 819.2a55.296 55.296 0 0 1-73.984-2.752 52.608 52.608 0 0 1-2.816-72.512l233.6-228.928-233.6-228.992a52.736 52.736 0 0 1-17.536-53.056 53.952 53.952 0 0 1 40.192-39.424c19.904-4.672 40.832 1.92 54.144 17.216l272.32 266.88c9.92 9.792 15.616 23.04 15.808 36.8z"
        fill="currentColor"
      />
    </svg>
  );
}
