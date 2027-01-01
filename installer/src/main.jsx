import { createRoot } from 'react-dom/client';
import Installer from './Installer';
import NativeTitleTooltips from '../../src/components/ui/NativeTitleTooltips';

const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
document.documentElement.dataset.installer = '';
/** 首次绘制和系统主题改变时同步编辑器、Prism 与浮层。 */
function applyTheme() {
  document.documentElement.dataset.theme = systemTheme.matches ? 'dark' : 'light';
}
applyTheme();
systemTheme.addEventListener('change', applyTheme);
if (import.meta.hot)
  import.meta.hot.dispose(() => systemTheme.removeEventListener('change', applyTheme));

createRoot(document.getElementById('root')).render(
  <>
    <Installer />
    <NativeTitleTooltips />
  </>,
);
