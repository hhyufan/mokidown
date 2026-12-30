const activeStyles = new Map();
const ROOT = '.md-preview';

// 只在选择器顶层逗号处分隔，保留 :is()、:not() 和字符串内的逗号。
/** 拆分并列样式选择器。 */
function splitSelectors(text) {
  const selectors = []; let start = 0, depth = 0, quote = '', escaped = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (escaped) { escaped = false; continue; }
    if (char === '\\') { escaped = true; continue; }
    if (quote) { if (char === quote) quote = ''; continue; }
    if (char === '"' || char === "'") { quote = char; continue; }
    if (char === '(' || char === '[') depth++;
    if (char === ')' || char === ']') depth--;
    if (char === ',' && depth === 0) { selectors.push(text.slice(start, index).trim()); start = index + 1; }
  }
  selectors.push(text.slice(start).trim()); return selectors;
}

/**
 * 借助临时样式表解析插件 CSS，为每条选择器限定 Markdown 预览范围，独立的 :root 或 :scope 指向预览根节点。
 * 仅处理普通规则、@media 和 @supports。外部资源、转义、嵌套样式规则及固定定位等会触发异常。
 * @returns {string} 编译后的 CSS。无论编译是否成功都会移除临时样式表。
 */
export function scopeMarkdownCss(css) {
  if (typeof css !== 'string' || css.length > 128 * 1024) throw new Error('Markdown stylesheet exceeds 128 KiB');
  if (/\\|@import|@font-face|url\s*\(|image-set\s*\(|expression\s*\(/i.test(css)) throw new Error('Stylesheets must use local declarations without external resources or escaped tokens');
  const parser = document.createElement('style'); parser.media = 'not all'; parser.textContent = css;
  document.head.append(parser);
  /** 将插件样式限制在指定作用区域。 */
  const compile = (rules) => Array.from(rules).map((rule) => {
    if (rule.type === 1) {
      if (rule.cssRules?.length) throw new Error('Flatten nested CSS before packaging');
      const selectors = splitSelectors(rule.selectorText).map((selector) => {
        if (/^[+~>]/.test(selector)) throw new Error('Relative CSS selectors are unsupported');
        if (selector === ':root' || selector === ':scope') return ROOT;
        return `${ROOT} ${selector}`;
      });
      // 禁止固定和粘性定位，减少预览内容滚动时遮挡宿主控件的风险。
      for (const property of ['position', 'z-index']) {
        const value = rule.style.getPropertyValue(property).trim();
        if (property === 'position' && /^(fixed|sticky)$/i.test(value)) throw new Error('Fixed and sticky positioning are outside Markdown styling scope');
      }
      return `${selectors.join(',')} { ${rule.style.cssText} }`;
    }
    if (rule.type === 4) return `@media ${rule.conditionText || rule.media.mediaText} { ${compile(rule.cssRules)} }`;
    if (rule.type === 12) return `@supports ${rule.conditionText} { ${compile(rule.cssRules)} }`;
    throw new Error('Only CSS rules, @media and @supports are supported');
  }).join('\n');
  try { return compile(parser.sheet.cssRules); } finally { parser.remove(); }
}

/**
 * 注册或替换插件的 Markdown 样式。按插件与样式标识复用节点，编译失败时保留上一次有效内容。
 * @param {string} pluginId 样式所属插件。
 * @param {string} id 插件内的样式标识。
 * @param {string} target 仅支持 markdown。
 * @param {string} css 尚未限定作用域的样式文本。
 */
export function setPluginStyle(pluginId, id, target, css) {
  if (target !== 'markdown' || !/^[a-z0-9][a-z0-9.-]{0,79}$/.test(id || '')) throw new Error('Invalid plugin style target or ID');
  const compiled = scopeMarkdownCss(css);
  const key = `${pluginId}:${id}`;
  const style = activeStyles.get(key) || document.createElement('style');
  style.dataset.pluginStyle = key; style.textContent = compiled;
  if (!style.isConnected) document.head.append(style);
  activeStyles.set(key, style);
}
/** 移除指定插件的一项样式并解除节点引用，重复调用不会影响其他样式。 */
export function removePluginStyle(pluginId, id) {
  const key = `${pluginId}:${id}`; activeStyles.get(key)?.remove(); activeStyles.delete(key);
}
/** 在插件停用或重载时清除该插件注入的全部样式节点及登记记录。 */
export function clearPluginStyles(pluginId) {
  for (const key of activeStyles.keys()) if (key.startsWith(`${pluginId}:`)) { activeStyles.get(key).remove(); activeStyles.delete(key); }
}
