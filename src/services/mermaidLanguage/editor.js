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

// Both editors use the same categories and the same snippet placeholders.
export const completionTypes = {
  keyword: 'Keyword', node: 'Variable', variable: 'Variable', subgraph: 'Module',
  class: 'Class', type: 'TypeParameter', constant: 'Constant', shape: 'Struct',
  property: 'Property', value: 'Value', function: 'Function', operator: 'Operator',
  snippet: 'Snippet',
};
