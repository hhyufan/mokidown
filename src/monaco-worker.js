/** @file 注册 Monaco 的 Worker 工厂，按语言标签选择对应的后台服务。 */

import editorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';
import jsonWorker from 'monaco-editor/esm/vs/language/json/json.worker?worker';
import cssWorker from 'monaco-editor/esm/vs/language/css/css.worker?worker';
import htmlWorker from 'monaco-editor/esm/vs/language/html/html.worker?worker';
import tsWorker from 'monaco-editor/esm/vs/language/typescript/ts.worker?worker';
// Monaco 的语言与主题注册由 `src/utils/monacoRuntimeBoot.js` 统一负责，它会在
// 任何编辑器实例创建之前完成注册。这里只负责 worker 路由。

self.MonacoEnvironment = {
  /**
   * 按标签创建独立 Worker。CSS、HTML 和 TypeScript 各自的相关语言共用对应实现。
   * @param {string} _ Monaco 传入的 Worker 标识，此处仅使用标签分派。
   * @param {string} label 请求服务的语言或功能标签。
   * @returns {Worker} 对应的语言服务实例，未匹配的标签使用通用编辑器 Worker。
   */
  getWorker(_, label) {
    if (label === 'json') {
      return new jsonWorker();
    }
    if (label === 'css' || label === 'scss' || label === 'less') {
      return new cssWorker();
    }
    if (label === 'html' || label === 'handlebars' || label === 'razor') {
      return new htmlWorker();
    }
    if (label === 'typescript' || label === 'javascript') {
      return new tsWorker();
    }
    return new editorWorker();
  },
};
