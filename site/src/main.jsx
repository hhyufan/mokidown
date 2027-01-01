import { createRoot } from 'react-dom/client';
import WorkspaceIntro from './PosterPlayer';
import FeatureSections from './FeatureSections';
import './site.css';
import '../../installer/src/scrollbar.css';

import i18n from '../../src/i18n';

/** 官网语言由导航设置控制，初次加载和切换后都更新演示组件。 */
function updateLocale(language) {
  const locale = language || (navigator.language.startsWith('zh') ? 'zh' : 'en');
  if (locale !== i18n.language) void i18n.changeLanguage(locale);
}
updateLocale(localStorage.getItem('mokidown-home-locale'));
window.addEventListener('moki:locale', (event) => updateLocale(event.detail));
for (const host of document.querySelectorAll('[data-moki-posters]')) {
  createRoot(host).render(<WorkspaceIntro />);
}
for (const host of document.querySelectorAll('[data-moki-features]')) {
  createRoot(host).render(<FeatureSections />);
}
