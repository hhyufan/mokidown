import { syntaxForeground } from '@utils/syntaxPalette';
import usePluginContributions from '@store/usePluginContributions';

const registeredDisposables = new Map();

/** 将配置中的正则声明恢复为表达式。 */
function deserializeRegexValue(value) {
  if (value && typeof value === 'object' && !Array.isArray(value) && typeof value.__regex === 'string') {
    const flags = typeof value.flags === 'string' ? value.flags.replace(/[^dgimsuvy]/g, '') : '';
    return new RegExp(value.__regex, flags);
  }
  if (Array.isArray(value)) return value.map(deserializeRegexValue);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = deserializeRegexValue(v);
    return out;
  }
  return value;
}

/** 去掉首尾空白和前导井号，返回 3 至 8 位的十六进制色值。格式不符时返回 undefined。 */
export function normalizeHexColor(value) {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim().replace(/^#/, '');
  return /^[0-9a-fA-F]{3,8}$/.test(trimmed) ? trimmed : undefined;
}

/** 读取当前插件贡献的词法主题规则，优先采用对应明暗模式的前景色。没有有效颜色或字形的规则会被跳过。 */
export function pluginTokenRules(dark) {
  const languages = usePluginContributions.getState().languages || [];
  const rules = [];
  for (const language of languages) {
    for (const rule of language.tokenRules || []) {
      if (!rule || typeof rule.token !== 'string') continue;
      const foreground = syntaxForeground(rule.role, dark) ?? normalizeHexColor(
        dark ? (rule.darkForeground ?? rule.foreground) : (rule.lightForeground ?? rule.foreground),
      );
      const entry = { token: rule.token };
      if (foreground) entry.foreground = foreground;
      if (typeof rule.fontStyle === 'string' && rule.fontStyle.trim()) {
        entry.fontStyle = rule.fontStyle.trim();
      }
      if (entry.foreground || entry.fontStyle) rules.push(entry);
    }
  }
  return rules;
}

/** 编译插件提供的 Monarch 分词规则。 */
function compileMonarchLanguage(monarch) {
  if (!monarch || typeof monarch !== 'object' || !monarch.tokenizer || typeof monarch.tokenizer !== 'object') {
    return null;
  }
  const compiled = deserializeRegexValue(monarch);
  if (!compiled.tokenizer || typeof compiled.tokenizer !== 'object') return null;
  return compiled;
}

/** 将插件配置转为编辑器语言选项。 */
function compileLanguageConfiguration(config) {
  if (!config || typeof config !== 'object') return null;
  return deserializeRegexValue(config);
}

/**
 * 把已启用插件的语言贡献同步到 Monaco。签名变化或插件卸载时释放分词器和语言配置，保留已注册的语言标识。
 * @param {object} monaco 目标编辑器命名空间。
 * @param {Function} [refreshThemes] 同步结束后重新应用插件的词法主题规则。
 */
export function syncPluginLanguagesToMonaco(monaco, refreshThemes) {
  if (!monaco?.languages) return;
  const languages = usePluginContributions.getState().languages || [];
  const activeKeys = new Set();

  for (const lang of languages) {
    const key = `${lang.pluginId}:${lang.id}`;
    activeKeys.add(key);
    const prev = registeredDisposables.get(key);
    if (prev && prev.signature === lang.signature) continue;
    prev?.disposables.forEach((d) => {
      try { d?.dispose?.(); } catch { /* ignore */ }
    });

    const disposables = [];
    if (!monaco.languages.getLanguages().some((item) => item.id === lang.id)) {
      monaco.languages.register({
        id: lang.id,
        extensions: (lang.extensions || []).map((ext) => (ext.startsWith('.') ? ext : `.${ext}`)),
        aliases: lang.aliases?.length ? lang.aliases : [lang.id],
      });
    }
    const monarch = compileMonarchLanguage(lang.monarch);
    if (monarch && typeof monaco.languages.setMonarchTokensProvider === 'function') {
      disposables.push(monaco.languages.setMonarchTokensProvider(lang.id, monarch));
    }
    const configuration = compileLanguageConfiguration(lang.configuration);
    if (configuration && typeof monaco.languages.setLanguageConfiguration === 'function') {
      disposables.push(monaco.languages.setLanguageConfiguration(lang.id, configuration));
    }
    registeredDisposables.set(key, { signature: lang.signature, disposables });
  }

  for (const [key, entry] of registeredDisposables) {
    if (!activeKeys.has(key)) {
      entry.disposables.forEach((d) => {
        try { d?.dispose?.(); } catch { /* ignore */ }
      });
      registeredDisposables.delete(key);
    }
  }

  refreshThemes?.();
}
