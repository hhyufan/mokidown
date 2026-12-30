// 只公开视觉属性名称。图片路径、工作区状态及插件自行定义的变量不跨越沙箱边界。
const publicTokens = [
  'bg',
  'surface',
  'sidebar',
  'border',
  'border-light',
  'text',
  'text-sec',
  'text-dim',
  'accent',
  'accent-bg',
  'accent-light',
  'hover',
  'active',
  'selection-bg',
  'success',
  'warning',
  'error',
  'info',
  'radius',
  'radius-sm',
  'shadow',
  'shadow-lg',
  'font-app',
  'font-editor',
  'moki-control-border',
  'moki-workspace-surface',
  'moki-scrollbar-size',
  'moki-scrollbar-radius',
  'moki-scrollbar-thumb',
  'moki-scrollbar-thumb-hover',
  'moki-scrollbar-thumb-active',
  'moki-scrollbar-track',
  'moki-background-base',
  'moki-default-background-tone',
  'moki-background-wash',
  'moki-colored-option-hover',
  'moki-control-border-opacity',
  'code-caret',
  'duration-theme-switch',
  'moki-rainbow-0',
  'moki-rainbow-1',
  'moki-rainbow-2',
  'moki-rainbow-3',
  'moki-scrollbar-fade-in',
  'moki-scrollbar-fade-out',
  'moki-scrollbar-color',
  'moki-glass-surface',
  'moki-glass-hover',
  'moki-glass-selected',
  'moki-segmented-rail',
  'moki-segmented-thumb',
  'moki-control-surface',
  'moki-control-hover',
  'moki-control-selected',
  'moki-control-rail',
  'moki-control-placeholder',
  'moki-control-primary',
  'moki-control-danger',
  'moki-control-primary-text',
  'moki-control-danger-text',
];

/** 从实际渲染根节点读取当前生效的主题变量，供非 DOM 插件与隔离 HTML 视图按需取用。 */
export function hostThemeTokens() {
  const css = getComputedStyle(document.documentElement);
  const tokens = {};
  for (const key of publicTokens) {
    const name = '--' + key;
    const value = css.getPropertyValue(name).trim();
    if (value && !/url\(|image-set\(/i.test(value)) tokens[name] = value;
  }
  return tokens;
}
