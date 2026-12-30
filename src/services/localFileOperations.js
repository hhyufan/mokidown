import useEditorStore from '@store/useEditorStore';
import { getBuffer, flushEditorBuffer } from '@utils/editorBuffer';
import i18n from '@/i18n';
import { prepareSettingsDocumentSave } from './settingsDocuments';
import { readFileContent, saveFile } from '@utils/tauriApi';
import {
  classifyFileVersions,
  getDiskBaseline,
  rememberDiskBaseline,
  withFileOperation,
} from './localFileGuard';

let composingTarget = null;
/** 登记输入法组词的宿主。DOM 已卸载或调用方明确结束组词后即可恢复读写。 */
export function setLocalFileComposing(target) {
  composingTarget = target;
}
/** 判断输入法是否仍在组词。 */
const isInputComposing = () => composingTarget === true || Boolean(composingTarget?.isConnected);

/**
 * 在路径队列内读取磁盘并比较三方正文。每次异步读取结束后重新取标签和缓冲区，
 * 避免在核对期间切换文件、关闭标签或继续输入时误用旧状态。过期请求返回 null。
 */
async function inspectFile(path, isCurrent = () => true, tabId, replacement) {
  /** 匹配本地文件与当前标签。 */
  const matches = (tab) => !tab.image && tab.path === path && (!tabId || tab.id === tabId);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    if (!isCurrent() || !useEditorStore.getState().tabs.some(matches)) return null;
    const baseline = getDiskBaseline(path);
    const disk = await readFileContent(path).catch(() => null);
    if (!isCurrent()) return null;
    if (baseline !== getDiskBaseline(path)) continue;
    const state = useEditorStore.getState();
    const tab = state.tabs.find(matches);
    if (!tab) return null;
    flushEditorBuffer(tab.id);
    if (!isCurrent()) return null;
    const editorContent = getBuffer(tab.id, tab.content || '');
    const diskContent = disk?.content || '';
    return {
      state,
      tab,
      disk,
      editorContent,
      diskContent,
      outcome:
        disk?.blockedReason && disk.blockedReason !== 'missing'
          ? 'blocked'
          : disk?.success
            ? classifyFileVersions({
                baseContent: baseline?.content ?? tab.content ?? '',
                editorContent: replacement ?? editorContent,
                diskContent,
              })
            : 'unavailable',
    };
  }
  return null;
}

/** 清除已解决的冲突，保留其他文档的待确认状态。 */
function clearConflict(path) {
  useEditorStore.getState().clearExternalFileConflict(path);
}

/** 纯 ASCII 的本机编码文件也会被识别为 UTF-8，保留已知代码页，以便下次输入非 ASCII 字符。 */
function confirmedEncoding({ disk, diskContent, tab }) {
  if (
    disk.encoding === 'UTF-8' &&
    tab.encoding &&
    !/^utf/i.test(tab.encoding) &&
    !/[^\p{ASCII}]/u.test(diskContent)
  )
    return tab.encoding;
  return disk.encoding || tab.encoding || 'UTF-8';
}

/** 相同的磁盘版本只提示一次，区分内容变化、文件消失与读取限制。 */
function reportConflict(path, version) {
  const { state, tab, disk, diskContent } = version;
  const conflict = state.externalFileConflicts.get(path);
  const kind = version.outcome === 'blocked' ? 'blocked' : disk?.success ? 'modified' : 'removed';
  if (
    conflict?.path === path &&
    conflict.kind === kind &&
    conflict.diskContent === disk?.content &&
    (!disk?.success || conflict.encoding === (disk.encoding || tab.encoding)) &&
    conflict.blockedReason === disk?.blockedReason
  )
    return;
  state.setExternalFileConflict({
    path,
    tabId: tab.id,
    kind,
    ...(kind === 'blocked' ? { blockedReason: disk.blockedReason, message: disk.message } : {}),
    ...(disk?.success
      ? {
          diskContent,
          encoding: disk.encoding || tab.encoding,
          lineEnding: disk.line_ending || tab.lineEnding,
        }
      : {}),
  });
}

/** 用确认过的磁盘版本更新标签，并把新正文记作下一次冲突比对基线。 */
function reloadExternal(path, version) {
  const { state, tab, disk, diskContent } = version;
  if (
    !state.replaceTabContent(tab.id, {
      content: diskContent,
      encoding: disk.encoding || tab.encoding,
      lineEnding: disk.line_ending || tab.lineEnding,
    })
  )
    return false;
  rememberDiskBaseline(path, diskContent, disk);
  clearConflict(path);
  return true;
}

/**
 * 同一路径串行核对并保存。自动保存可在排队或核对磁盘期间失效，写入前再检查一次。
 * @param {string} path 保存目标。
 * @param {string} initialContent 请求发起时的正文，应用差异前用来验证内容没有变化。
 * @param {string | undefined} encoding 仅在明确请求转码时指定，默认沿用本次核对到的磁盘编码。
 * @param {string} tabId 原始标签标识。
 * @param {number | undefined} expectedRevision 期望的外部内容版本，避免覆盖已重载的文档。
 * @param {{replacement?: string, signal?: AbortSignal}} [options] 差异应用后的候选正文和取消信号。
 */
export function saveExistingFile(
  path,
  initialContent,
  encoding,
  tabId,
  expectedRevision,
  { replacement, signal } = {},
) {
  return withFileOperation(path, async () => {
    /** 确认请求未取消且输入已结束。 */
    const isCurrent = () =>
      !signal?.aborted &&
      !isInputComposing() &&
      (replacement === undefined || getBuffer(tabId, initialContent) === initialContent) &&
      (expectedRevision == null ||
        useEditorStore
          .getState()
          .tabs.some(
            (tab) =>
              tab.id === tabId &&
              tab.path === path &&
              (tab.contentRevision ?? 0) === expectedRevision,
          ));
    const version = await inspectFile(path, isCurrent, tabId, replacement);
    if (!version || !isCurrent()) {
      return { success: false, superseded: true, composing: isInputComposing() };
    }
    const { state, tab, outcome, editorContent, diskContent } = version;
    if (
      outcome === 'conflict' ||
      outcome === 'unavailable' ||
      outcome === 'blocked' ||
      (outcome === 'external-only' && replacement !== undefined)
    ) {
      reportConflict(path, version);
      return { success: false, conflict: true };
    }
    if (outcome === 'external-only') {
      reloadExternal(path, version);
      return { success: false, externalReloaded: true };
    }
    const content = replacement ?? editorContent;
    let publishSettings;
    try {
      publishSettings = prepareSettingsDocumentSave(path, content);
    } catch (error) {
      return { success: false, message: i18n.t(error.message, { defaultValue: error.message }) };
    }
    // 同一正文可能已经被外部工具转码。只有正文和目标编码都一致时才跳过写入。
    const diskEncoding = confirmedEncoding(version);
    const targetEncoding = encoding || diskEncoding;
    const sameContent = outcome === 'converged' || content === diskContent;
    const result =
      sameContent && targetEncoding.toUpperCase() === diskEncoding.toUpperCase()
        ? { success: true, converged: true, file_path: path, encoding: diskEncoding }
        : await saveFile(path, content, targetEncoding, { operationHeld: true });
    if (result?.success) {
      publishSettings?.();
      rememberDiskBaseline(path, content);
      const latest = useEditorStore.getState();
      const current = latest.tabs.find((item) => item.id === tab.id && item.path === path);
      // 原生写入一旦发出就无法撤回。即使回执迟到，也不能清除后来发生的冲突，
      // 或把旧文档的保存状态写到同路径的新标签上。
      if (signal?.aborted && (current !== tab || latest.externalFileConflicts.has(path))) {
        return { ...result, superseded: true };
      }
      if (current) {
        const savedEncoding = result.encoding || targetEncoding;
        // 差异应用成功后才替换正文，写入期间的新编辑仍留在缓冲区。
        if (
          content !== editorContent &&
          current.contentRevision === tab.contentRevision &&
          getBuffer(tab.id, current.content) === editorContent
        ) {
          state.replaceTabContent(tab.id, { content, encoding: savedEncoding });
        } else {
          state.markTabSaved(tab.id, content, savedEncoding);
        }
      }
      clearConflict(path);
    }
    return { ...result, savedContent: content, previousContent: editorContent };
  });
}

/** 处理用户确认的冲突。与保存共用队列，应用前复查磁盘，避免恢复过时副本。 */
export function restoreExternalDisk(conflict) {
  const { path, tabId } = conflict;
  /** 核对最新标签内容是否仍可替换。 */
  const isCurrent = () => {
    const current = useEditorStore.getState().externalFileConflicts.get(path);
    return current?.tabId === tabId;
  };
  return withFileOperation(path, async () => {
    if (!isCurrent() || isInputComposing()) return false;
    const version = await inspectFile(path, () => isCurrent() && !isInputComposing(), tabId);
    if (!version || version.tab.id !== tabId) return false;
    if (!version.disk?.success) {
      if (version.disk?.blockedReason) reportConflict(path, version);
      return false;
    }
    return reloadExternal(path, version);
  });
}

/** 核对文件监听事件。原子替换期间的首次读空暂不提示文件已删除。 */
export function reconcileFileChange(path, { isCurrent = () => true, confirmMissing = false } = {}) {
  return withFileOperation(path, async () => {
    const version = await inspectFile(path, () => isCurrent() && !isInputComposing());
    if (!version) return 'superseded';
    const { state, tab, outcome, diskContent } = version;
    if (outcome === 'blocked') {
      reportConflict(path, version);
      return outcome;
    }
    if (outcome === 'unavailable') {
      if (confirmMissing) reportConflict(path, version);
      return outcome;
    }
    if (outcome === 'conflict') reportConflict(path, version);
    else if (outcome === 'external-only') reloadExternal(path, version);
    else {
      rememberDiskBaseline(path, diskContent, version.disk);
      // 仅编码改变时更新磁盘快照，保留未保存的缓冲区、撤销记录和内容版本。
      const encoding = confirmedEncoding(version);
      const editorConverged =
        version.editorContent === diskContent &&
        (tab.content !== diskContent ||
          tab.modified ||
          state.tabRenderList.some((item) => item.id === tab.id && item.modified));
      if (encoding !== tab.encoding || editorConverged) {
        state.markTabSaved(tab.id, diskContent, encoding);
      }
      clearConflict(path);
    }
    return outcome;
  });
}

/** 合并同路径的密集事件，等原子替换间隙结束后再次确认文件是否真的消失。 */
export function createFileChangeObserver({
  delay = 100,
  maxWait = 400,
  isComposing = () => false,
  onError = console.warn,
} = {}) {
  const pending = new Map();
  let disposed = false;
  /** 合并同路径的外部变化。 */
  const schedule = (event) => {
    if (disposed || !event?.path) return;
    const previous = pending.get(event.path);
    if (previous) clearTimeout(previous.timer);
    // 连续写入时保留第一次事件的截止时间，避免反复延后首次读盘。
    const entry = { deadline: previous?.deadline ?? Date.now() + maxWait };
    pending.set(event.path, entry);
    /** 只保留当前路径最后一次任务。 */
    const isCurrent = () => !disposed && pending.get(event.path) === entry;
    /** 重新检查磁盘状态与标签差异。 */
    const check = async (confirmMissing = false) => {
      if (!isCurrent()) return;
      entry.deadline = null;
      if (isComposing() || isInputComposing()) {
        entry.timer = setTimeout(() => check(confirmMissing), delay);
        return;
      }
      try {
        const outcome = await reconcileFileChange(event.path, {
          /** 排除组合输入期间的刷新。 */
          isCurrent: () => isCurrent() && !isComposing(),
          confirmMissing,
        });
        if (!isCurrent()) return;
        if (outcome === 'superseded' && (isComposing() || isInputComposing())) {
          entry.timer = setTimeout(() => check(confirmMissing), delay);
        } else if (outcome === 'unavailable' && !confirmMissing) {
          entry.timer = setTimeout(() => check(true), delay);
        } else pending.delete(event.path);
      } catch (error) {
        if (isCurrent()) pending.delete(event.path);
        onError(error);
      }
    };
    entry.timer = setTimeout(
      () => check(),
      Math.min(delay, Math.max(0, entry.deadline - Date.now())),
    );
  };
  /** 停止调度并清理待处理事件。 */
  schedule.dispose = () => {
    disposed = true;
    pending.forEach((entry) => clearTimeout(entry.timer));
    pending.clear();
  };
  return schedule;
}
