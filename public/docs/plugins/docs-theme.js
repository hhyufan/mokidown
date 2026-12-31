// 在正文和样式表之前确定主题，避免首帧闪白。内置文档不读取或修改官网偏好。
(() => {
  const root = document.documentElement;
  try {
    if (localStorage.getItem('mokidown-docs-source') === 'js') root.dataset.source = 'js';
  } catch {
    // 禁用持久存储时默认展示 TypeScript 入口。
  }
  const frame = window.frameElement;
  const params = new URLSearchParams(location.search);
  /** 应用宿主传入的主题与背景偏好。 */
  function applyHost(theme, transparent) {
    if (theme !== 'dark' && theme !== 'light') return;
    root.dataset.mokiPreviewTheme = root.dataset.theme = theme;
    root.toggleAttribute('data-embedded', transparent);
  }
  if (frame?.hasAttribute('data-moki-docs')) {
    /** 从宿主重新读取显示偏好。 */
    const sync = () => applyHost(frame.dataset.mokiDocs, frame.hasAttribute('data-wallpaper'));
    sync();
    window.addEventListener('pageshow', sync);
  } else {
    const preference = matchMedia('(prefers-color-scheme: dark)');
    /** 按当前显示偏好同步页面主题。 */
    function sync() {
      if (root.dataset.mokiPreviewTheme) return;
      let selected = new URLSearchParams(location.search).get('theme');
      try {
        selected ||= localStorage.getItem('mokidown-home-theme');
      } catch {
        // 浏览器可能限制本地存储。
      }
      root.dataset.theme =
        selected === 'dark' || (!selected && preference.matches) ? 'dark' : 'light';
      document
        .getElementById('theme-toggle')
        ?.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
    }
    sync();
    preference.addEventListener('change', sync);
    if (params.get('transparent') === '1') root.dataset.embedded = 'true';
  }
  if (window.parent !== window)
    window.addEventListener('message', (event) => {
      if (event.source !== window.parent || event.data?.type !== 'mokidown:preview-theme') return;
      applyHost(event.data.editorTheme, Boolean(event.data.enabled));
    });

  // 不支持跨文档过渡的 WebView 只淡入正文，不延迟导航。
  if ('onpagereveal' in window) {
    window.addEventListener('pagereveal', (event) => {
      root.classList.toggle('docs-fade-in', !event.viewTransition);
    });
  } else root.classList.add('docs-fade-in');
})();
