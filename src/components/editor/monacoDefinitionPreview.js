import { problemPathKey } from '@store/useProblemsStore';

/**
 * Ctrl 悬停会额外请求定义源码。独立版 Monaco 只能解析已加载的模型，
 * 未打开的文件交给工作区在实际跳转时读取，不能让预览产生未处理的拒绝。
 * 只适配当前编辑器的预览控制器，保留定义提供器和 F12 的全部跳转目标。
 */
export function bindMonacoDefinitionPreview(monaco, editor) {
  const controller = editor.getContribution?.('editor.contrib.gotodefinitionatposition');
  const resolver = controller?.textModelResolverService;
  if (!resolver?.createModelReference) return;

  const preview = Object.create(resolver);
  /** 优先按原 URI 解析，盘符大小写不同时复用已打开的本地文档。 */
  preview.createModelReference = (resource) => {
    let model = monaco.editor.getModel(resource);
    if (!model && resource.scheme === 'file' && !resource.query && !resource.fragment) {
      const key = problemPathKey(resource.fsPath);
      model = monaco.editor
        .getModels()
        .find(
          ({ uri }) =>
            uri.scheme === 'file' &&
            !uri.query &&
            !uri.fragment &&
            problemPathKey(uri.fsPath) === key,
        );
    }
    if (model) return resolver.createModelReference(model.uri);
    return Promise.resolve({
      object: null,
      /** 兼容控制器释放空引用的分支，未创建临时模型，无资源需要回收。 */
      dispose() {},
    });
  };
  controller.textModelResolverService = preview;
  return () => {
    if (controller.textModelResolverService === preview)
      controller.textModelResolverService = resolver;
  };
}
