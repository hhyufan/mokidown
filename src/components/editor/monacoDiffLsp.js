import useLspStore from '@store/useLspStore';
import { diagnosticPath } from '@store/useProblemsStore';
import { jumpToProblem } from '@/services/problemNavigation';
import { attachMonacoLsp, toPosition } from '@/services/monacoLsp';
import { languageSuggestionOptions } from '@/services/monacoLanguageServices';
import { bindMonacoDefinitionPreview } from './monacoDefinitionPreview';

/** 两侧使用各自的内存模型和源文件路径，同名快照也不能复用工作区正文或对方的会话。 */
export function bindMonacoDiffLsp(monaco, diff, original, modified, openFile) {
  if (!window.__TAURI_INTERNALS__) return;
  const panes = [
    [diff.getOriginalEditor(), original, true],
    [diff.getModifiedEditor(), modified, !!modified.readOnly],
  ].map(([editor, file, readOnly]) => {
    const model = editor.getModel();
    const binding = attachMonacoLsp(monaco, model, file, { comparison: true, readOnly });
    const stopPreview = bindMonacoDefinitionPreview(monaco, editor);
    /** 按当前插件开关决定词汇候选来源，避免留下上一个服务的菜单。 */
    const updateSuggestions = () => {
      if (readOnly) return;
      editor.trigger('language-services', 'hideSuggestWidget', null);
      editor.trigger('language-services', 'closeParameterHints', null);
      editor.updateOptions(languageSuggestionOptions(model.getLanguageId()));
    };
    updateSuggestions();
    return { editor, binding, stopPreview, updateSuggestions };
  });
  // 直接从历史或恢复入口启动时，普通编辑器可能还没创建。跨文件定位等待目标标签就绪。
  const opener = openFile && monaco.editor.registerEditorOpener({
    /** 同一文档的定义已指向本栏内存模型，交给 Monaco 在原处定位。 */
    async openCodeEditor(source, resource, selection) {
      if (resource.scheme !== 'file' || !panes.some((pane) => pane.editor === source)) return false;
      const start = selection?.startLineNumber
        ? { line: selection.startLineNumber - 1, character: selection.startColumn - 1 }
        : selection ? toPosition(selection) : { line: 0, character: 0 };
      const end = selection?.endLineNumber
        ? { line: selection.endLineNumber - 1, character: selection.endColumn - 1 }
        : start;
      return jumpToProblem({ filePath: diagnosticPath(resource), range: { start, end } }, openFile);
    },
  });
  const unsubscribe = useLspStore.subscribe((state, previous) => {
    if (state.revision === previous.revision) return;
    for (const pane of panes) {
      if (pane.binding.refresh(state, previous)) pane.updateSuggestions();
    }
  });
  return () => {
    unsubscribe();
    opener?.dispose();
    for (const pane of panes) {
      pane.stopPreview?.();
      pane.binding.dispose();
    }
  };
}
