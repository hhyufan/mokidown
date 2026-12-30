import useEditorStore, { getEditorViewMode } from '@store/useEditorStore';
import usePluginContributions, { findCustomEditorForTab } from '@store/usePluginContributions';
import useProblemsStore from '@store/useProblemsStore';
import { isMarkdownTab } from '@utils/editorRendererBoot';
import { parseMarkdownLineHint } from '@utils/markdownAssets';

let latestLink = 0;

/**
 * 将链接或代码块的源码行交给 Monaco 在目标模型挂载后消费。
 * 行号从 1 开始，只定位到起始行首。切走时取消，避免再次打开该标签时覆盖恢复的光标。
 * @param {string} tabId 目标文档的实际标签标识。
 * @param {number} line Markdown 中的源码行号。
 */
export function requestMarkdownLineJump(tabId, line) {
  if (
    !tabId ||
    tabId !== useEditorStore.getState().activeTabId ||
    !Number.isSafeInteger(line) ||
    line < 1
  )
    return;
  const start = { line: line - 1, character: 0 };
  const { requestJump, finishJump } = useProblemsStore.getState();
  requestJump({ kind: 'markdown', tabId, range: { start, end: start } });
  const pending = useProblemsStore.getState().pendingJump;
  if (pending?.range?.start !== start) return;
  const stopTab = useEditorStore.subscribe(({ activeTabId }) => {
    if (activeTabId !== tabId) finishJump(pending.token);
  });
  // 请求完成或被诊断、其他链接替换时立即释放两个订阅。
  const stopJump = useProblemsStore.subscribe(({ pendingJump }) => {
    if (pendingJump === pending) return;
    stopTab();
    stopJump();
  });
}

/** 解析链接中的行号提示。 */
function lineHint(hash, anchor) {
  const image = anchor.querySelector('img');
  return (
    parseMarkdownLineHint(hash) ??
    parseMarkdownLineHint(
      [
        anchor.textContent,
        anchor.getAttribute('aria-label'),
        image?.getAttribute('alt'),
        image?.dataset.mokiTooltip,
      ]
        .filter(Boolean)
        .join(' '),
    )
  );
}

/** 判断目标文件是否有独立预览。 */
function hasDedicatedPreview(tab) {
  return (
    isMarkdownTab(tab) ||
    /^(mgtree|html?|xhtml|svg)$/i.test(tab.ext) ||
    Boolean(findCustomEditorForTab(tab, usePluginContributions.getState().customEditors))
  );
}

/**
 * 两种 Markdown 预览共用的本地链接入口。读盘前提取行号，链接所在的节点可能随标签切换卸载。
 * 新链接或用户切到其他标签后，阻止旧读盘结果抢回焦点。普通链接保留原有的预览模式。
 * @param {{path:string, hash:string}} target 已解析的本地路径和锚点。
 * @param {HTMLAnchorElement} anchor 触发点击的链接，锚点无行号时从文字或图片说明提取。
 * @param {Function} openFileFromPath 文件管理器的打开函数，读盘完成后会核对 isCurrent。
 */
export async function openMarkdownLink({ path, hash }, anchor, openFileFromPath) {
  const hint = lineHint(hash, anchor);
  const request = ++latestLink;
  /** 检查导航期间目标标签是否仍有效。 */
  const isCurrent = () => request === latestLink;
  const stop = useEditorStore.subscribe((next, previous) => {
    if (
      isCurrent() &&
      next.activeTabId !== previous.activeTabId &&
      next.getTabByPath(path)?.id !== next.activeTabId
    ) {
      latestLink++;
    }
  });
  try {
    const opened = await openFileFromPath(path, path.split(/[\\/]/).pop() || path, { isCurrent });
    if (!opened || !hint || !isCurrent()) return;
    const state = useEditorStore.getState();
    const tab = state.getTabByPath(path);
    if (!tab || tab.id !== state.activeTabId || tab.image) return;
    // 普通文本即使在预览模式也由 Monaco 显示，只有专用预览需要显式切换到源码。
    if (getEditorViewMode(state) === 'preview' && hasDedicatedPreview(tab))
      state.setViewMode('edit');
    requestMarkdownLineJump(tab.id, hint.line);
  } finally {
    stop();
  }
}
