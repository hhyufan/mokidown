import useLspStore, { availablePlugins } from '@store/useLspStore';
export { disableBundledLanguageServices } from '@/utils/monacoBuiltinServices';

/**
 * Mermaid 和有可用插件的语言关闭文档词汇补全，避免将当前文档中的词误认作语言服务结果。
 * @returns {object} 可直接传给 Monaco 的补全选项，其余语言仅从当前文档取词。
 */
export function languageSuggestionOptions(language) {
  const managed = language === 'mermaid' || availablePlugins(useLspStore.getState()).some((plugin) => plugin.languages.includes(language));
  return { wordBasedSuggestions: managed ? 'off' : 'currentDocument' };
}
