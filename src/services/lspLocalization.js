import i18n from '@/i18n';
import { normalizeLanguage } from '@/i18n/language';

/** 各语言共用协议的 locale 字段，服务要求特定区域时使用各自的初始化配置。 */
export const lspLocale = () => (normalizeLanguage(i18n.language) === 'zh' ? 'zh-CN' : 'en-US');

/** 只有标准声明中的文档与返回值一致时才翻译，避免覆盖项目同名方法和 npm 包的原注释。 */
async function standardDocs(name, docs) {
  const { default: methods } = await import('virtual:mokidown-javascript-methods');
  if (!Object.hasOwn(methods, name)) return null;
  const text = docs.replace(/\s+/g, ' ').trim();
  const match = methods[name].find((entry) => entry.docs && entry.docs === text);
  if (!match) return null;
  const { methodSummary, parameterSummary } = await import('@/i18n/javascriptMethods');
  const summary = methodSummary(match.receiver, name);
  return summary && { summary, parameterSummary };
}

/** 只处理服务自动生成的说明和栏目名，保留项目原文、示例和参数位置。 */
function localizedContent(value, name, key) {
  if (key === 'mde.java') {
    const titles = {
      Parameters: 'languageServices.jsdoc.param',
      Returns: 'languageServices.jsdoc.returns',
      Throws: 'languageServices.jsdoc.throws',
      'See Also': 'languageServices.jsdoc.see',
    };
    return value
      .replace(/^Source: (?=\*\[.*\]\(file:)/, i18n.t('languageServices.source') + ' ')
      .replace(
        /^([*-] \*\*)(Parameters|Returns|Throws|See Also):(?=\*\*$)/gm,
        (_, prefix, title) => prefix + i18n.t(titles[title]),
      );
  }
  if (key === 'mde.html' || key === 'mde.css') {
    if (!value.includes('![Baseline icon](') && !value.includes('https://developer.mozilla.org/'))
      return value;
    const web = value
      .replaceAll('https://developer.mozilla.org/en-US/', 'https://developer.mozilla.org/zh-CN/')
      .replace(/^Syntax: /gm, i18n.t('languageServices.syntax') + ' ');
    if (name === 'title' && !value.startsWith('Contains a text representing advisory information'))
      return web;
    const term = 'languageServices.' + key.slice(4) + '.' + name;
    return name && i18n.exists(term)
      ? web.replace(/^[^\n]+(?=\n\n!\[Baseline icon\])/, () => i18n.t(term))
      : web;
  }
  return value;
}

/** 本地化悬停说明和 JSDoc 元数据。代码围栏中的标识符、类型和示例不做文本替换。 */
export async function localizedHover(items, name, key) {
  if (lspLocale() !== 'zh-CN') return items;
  return Promise.all(
    items.map(async (item) => {
      if (typeof item.value !== 'string') return item;
      if (key !== 'mde.typescript')
        return { ...item, value: localizedContent(item.value, name, key) };
      const match = item.value?.match(
        /^(\s*\x60{3}(?:typescript|javascript|ts|js)\b[\s\S]*?\x60{3}\s*)([\s\S]*)$/i,
      );
      if (!match) return item;
      const [, head, body] = match;
      const tags = body.search(/^\*@\w+\*/m);
      const docs = tags < 0 ? body : body.slice(0, tags);
      const local =
        name && /\b(?:method|function)\b/.test(head) && docs.trim()
          ? await standardDocs(name, docs)
          : null;
      const notes =
        tags < 0
          ? ''
          : body
              .slice(tags)
              .split(/(\x60{3}[\s\S]*?\x60{3})/)
              .map((part, index) =>
                index % 2
                  ? part
                  : part.replace(
                      /^\*@(\w+)\*(?: (\x60\w+\x60) — ([^\n]*))?/gm,
                      (all, tag, arg, description) => {
                        const key = 'languageServices.jsdoc.' + tag;
                        if (!i18n.exists(key)) return all;
                        const text =
                          arg && (local?.parameterSummary(arg.slice(1, -1)) || description);
                        return '*' + i18n.t(key) + '*' + (arg ? ' ' + arg + ' — ' + text : '');
                      },
                    ),
              )
              .join('');
      return {
        ...item,
        value: head + (local ? local.summary + (notes ? '\n\n' : '') : docs) + notes,
      };
    }),
  );
}

/** 参数面板的字符串偏移相对原签名，不改 label，只替换匹配内置库的说明。 */
export async function localizedSignature(signature) {
  if (lspLocale() !== 'zh-CN') return signature;
  const name = signature.label.match(/([\w$]+)(?:<[^()]*>)?\(/)?.[1];
  const docs = signature.documentation?.value ?? signature.documentation;
  if (!name || typeof docs !== 'string' || !docs.trim()) return signature;
  const local = await standardDocs(name, docs);
  if (!local) return signature;
  return {
    ...signature,
    documentation: local.summary,
    parameters: signature.parameters?.map((parameter) => {
      const label = Array.isArray(parameter.label)
        ? signature.label.slice(...parameter.label)
        : parameter.label;
      const text = local.parameterSummary(label?.match(/^\w+/)?.[0]);
      return text ? { ...parameter, documentation: text } : parameter;
    }),
  };
}

/** 向用户说明失败的阶段，系统错误信息保留原文便于排查。 */
export function serviceError(error) {
  const message = String(error?.message || error);
  for (const [prefix, key] of [
    ['LSP cache: ', 'cacheError'],
    ['Cannot create language tool temporary directory: ', 'cacheError'],
    ['LSP process tree: ', 'processError'],
    ['Unable to start language server: ', 'startError'],
    ['Request initialize failed with message: ', 'initializeError'],
  ]) {
    if (message.startsWith(prefix))
      return i18n.t(`languageServices.${key}`, { error: message.slice(prefix.length) });
  }
  return message;
}
