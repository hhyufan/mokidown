import i18n from '../../src/i18n';
import en from './posters.en.json';
import zh from './posters.zh.json';

// 海报只在安装器和官网加载，避免给编辑器入口增加演示文案。
i18n.addResourceBundle('zh', 'posters', zh);
i18n.addResourceBundle('en', 'posters', en);

/** 根据当前界面语言读取海报文案。 */
export const label = (key) => i18n.t(key, { ns: 'posters' });

/** 演示中的可视化输入和分栏预览共用一份 Markdown，清单最后一项沿用前一项的列表符。 */
export function sampleMarkdown({ compact = false } = {}) {
  const lines = label('sample').split('\n');
  if (compact) lines.splice(1, 1);
  const last = lines.pop();
  return lines.join('\n\n') + '\n- ' + last;
}
