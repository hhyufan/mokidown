import { localize as upstream, localize2 as upstream2 } from 'monaco-editor/esm/vs/nls.js';
import messages from 'virtual:moki-monaco-zh';
import { readInitialLanguage } from '@/i18n/language';

export { getNLSLanguage, getNLSMessages } from 'monaco-editor/esm/vs/nls.js';

// Monaco 加载各模块时就会生成部分界面文案，同一次启动使用统一的语言。
const startupLanguage = readInitialLanguage();

/** 查找 Monaco 消息对应的本地化文案。 */
function translate(message) {
  return startupLanguage === 'zh' && Object.hasOwn(messages, message) ? messages[message] : message;
}

/** 按原文查找中文译文，参数插值和数字索引的语言包消息仍交由 Monaco 处理。 */
export function localize(key, message, ...args) {
  return upstream(key, typeof key === 'number' ? message : translate(message), ...args);
}

/** 同时提供翻译后的显示文本和原文，保留调用方依赖的 original 字段与插值。 */
export function localize2(key, message, ...args) {
  if (typeof key === 'number') return upstream2(key, message, ...args);
  return {
    value: upstream(key, translate(message), ...args),
    original: upstream(key, message, ...args),
  };
}
