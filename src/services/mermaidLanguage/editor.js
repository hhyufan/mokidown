import { importWithRetry } from '@utils/lazyWithRetry';
import './tokens.scss';
import './completions.scss';

let loading;
/**
 * 延迟加载补全和高亮模块。并发调用共享一次加载，失败后清除缓存以便下次编辑时重试。
 * @returns {Promise<typeof import("./index")>} 语言服务入口，对应图表语法仍需单独预加载。
 */
export function loadMermaidLanguage() {
  loading ??= importWithRetry(() => import('./index')).catch(error => {
    loading = null;
    throw error;
  });
  return loading;
}

/** 将语义类别映射到编辑器与错误预览共用的 CSS 类名。 */
export const tokenClass = kind => 'mermaid-token-' + kind;

/**
 * 在显示错误预览前完成定位与高亮，避免大纲跳转和阅读器截图读到临时高度。
 * @param {string} code 传给渲染器的原始源码，保留原始换行以便解析错误偏移。
 * @param {unknown} error 渲染器抛出的异常或错误文本。
 * @returns {Promise<Object>} 诊断、统一为 LF 的展示源码及相应高亮区间。没有可靠行号时不生成高亮。
 */
export async function describeMermaidFailure(code, error) {
  const source = code.replace(/\r\n?/g, '\n');
  const raw = typeof error === 'string' ? error : error?.message || '';
  let diagnostic = { message: raw };
  let tokens = [];
  try {
    const language = await loadMermaidLanguage();
    diagnostic = language.parseMermaidDiagnostic(code, error);
    if (diagnostic.line) {
      await language.prepareMermaid([source]);
      tokens = language.highlightMermaid(source);
    }
  } catch {
    // 高亮模块不可用时仍保留渲染器消息和已经定位到的行列。
  }
  const primary = error?.diagnostics?.[0];
  return { ...diagnostic, source, tokens, code: primary?.code, expected: primary?.expected };
}

// 两种编辑器共用同一组候选类别与代码片段占位符，类别名在此映射到编辑器枚举。
export const completionTypes = {
  keyword: 'Keyword', node: 'Variable', variable: 'Variable', subgraph: 'Module',
  class: 'Class', type: 'TypeParameter', constant: 'Constant', shape: 'Struct',
  property: 'Property', value: 'Value', function: 'Function', operator: 'Operator',
  snippet: 'Snippet',
};
