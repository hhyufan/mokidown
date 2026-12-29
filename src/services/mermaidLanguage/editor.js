import { importWithRetry } from '@utils/lazyWithRetry';
import './tokens.scss';
import './completions.scss';

let loading;
export function loadMermaidLanguage() {
  return loading ??= importWithRetry(() => import('./index')).catch(error => {
    loading = null;
    throw error;
  });
}

export const tokenClass = kind => 'mermaid-token-' + kind;

// Resolve the location and tokens before mounting the preview, so outline
// navigation sees the final height and the reader doesn't take an early snapshot.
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
    // Keep the renderer message and any recovered location if highlighting fails.
  }
  const primary = error?.diagnostics?.[0];
  return { ...diagnostic, source, tokens, code: primary?.code, expected: primary?.expected };
}

// Both editors use the same categories and the same snippet placeholders.
export const completionTypes = {
  keyword: 'Keyword', node: 'Variable', variable: 'Variable', subgraph: 'Module',
  class: 'Class', type: 'TypeParameter', constant: 'Constant', shape: 'Struct',
  property: 'Property', value: 'Value', function: 'Function', operator: 'Operator',
  snippet: 'Snippet',
};
