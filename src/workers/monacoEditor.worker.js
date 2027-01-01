/** @file 沿用 Monaco 通用 Worker 的模型同步、差异计算和链接检测，在后台排除 XML 命名空间。 */
import { SimpleWorkerServer } from 'monaco-editor/esm/vs/base/common/worker/simpleWorker.js';
import { EditorSimpleWorker } from 'monaco-editor/esm/vs/editor/common/services/editorSimpleWorker.js';
import { EditorWorkerHost } from 'monaco-editor/esm/vs/editor/common/services/editorWorkerHost.js';
import { excludeXmlNamespaces } from './xmlNamespaceLinks';

class SourceWorker extends EditorSimpleWorker {
  /** 只过滤通用网址检测结果，保留语言插件提供的定义跳转和文档链接。 */
  async $computeLinks(uri) {
    const links = await super.$computeLinks(uri);
    const model = this._getModel(uri);
    return model && links?.length ? excludeXmlNamespaces(model, links) : links;
  }
}

/** 与 Monaco 的 editor.worker 一致，首条消息是启动信号，后续消息走原始协议。 */
globalThis.onmessage = () => {
  const server = new SimpleWorkerServer(
    (message, transfer) => globalThis.postMessage(message, transfer),
    (host) => new SourceWorker(EditorWorkerHost.getChannel(host), null),
  );
  /** 启动完成后把工作线程消息交给 Monaco 分发。 */
  globalThis.onmessage = (event) => server.onmessage(event.data);
};
