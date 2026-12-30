import useEditorStore from '@store/useEditorStore';
import useProblemsStore, { problemPathKey } from '@store/useProblemsStore';

let latestRequest = 0;
let latestTarget;
/**
 * 切换到问题所属文件的编辑视图并请求定位。按标签标识或规范化路径复用已打开的文档，找不到才调用打开函数。
 * 连续点击时以后一次请求为准，较慢的旧请求完成后会尝试恢复最近的定位目标。
 * @returns {Promise<boolean>} 已派发定位或已被后续请求取代时为 true，当前请求未找到目标标签时为 false。
 */
export async function jumpToProblem(problem, openFileFromPath) {
  const request = ++latestRequest;
  /** 查找诊断文件对应的现有标签。 */
  const findTab = () => useEditorStore.getState().tabs.find((tab) => tab.id === problem.tabId
    || Boolean(tab.path && problem.filePath && problemPathKey(tab.path) === problemPathKey(problem.filePath)));
  let tab = findTab();
  if (!tab && problem.filePath) {
    await openFileFromPath(problem.filePath, problem.fileName || problem.filePath.split(/[\\/]/).pop());
    tab = findTab();
  }
  if (request !== latestRequest) {
    if (latestTarget) {
      useEditorStore.getState().setActiveTab(latestTarget.tabId);
      useProblemsStore.getState().requestJump(latestTarget);
    }
    return true;
  }
  if (!tab) return false;
  useEditorStore.getState().setActiveTab(tab.id);
  useEditorStore.getState().setViewMode('edit');
  latestTarget = { tabId: tab.id, range: problem.range };
  useProblemsStore.getState().requestJump(latestTarget);
  return true;
}
