import { invoke } from '@utils/tauriInvoke';
import useEditorStore from '@store/useEditorStore';
import { flushEditorBuffer } from '@utils/editorBuffer';

/** 获取阅读窗口的文档快照。 */
function getMarkdownDocument(id, anyText = false) {
  flushEditorBuffer(id);
  const store = useEditorStore.getState();
  const tab = store.tabs.find((item) => item.id === id);
  if (!tab || tab.builtin || (!anyText && !/^(md|markdown|mdown|mdwn|mkd|mkdn|mdx)$/i.test(tab.ext))) return null;
  return {
    tab,
    document: { id: tab.id, name: tab.name, path: tab.path,
      content: store.getTabContent(id), modified: tab.modified || !tab.path,
      encoding: tab.encoding, lineEnding: tab.lineEnding },
  };
}

/**
 * 用标签当前缓冲的快照打开独立阅读器，可通过 position.screenX 和 screenY 指定屏幕位置。
 * @returns {Promise<boolean>} 非原生环境或标签不符合 Markdown 条件时返回 false，宿主打开成功后返回 true。
 */
export async function detachMarkdownTab(id, position = {}) {
  if (!window.__TAURI_INTERNALS__) return false;
  const snapshot = getMarkdownDocument(id);
  if (!snapshot) return false;
  const { tab, document } = snapshot;
  await invoke('open_reader_window', { document, x: position.screenX ?? null, y: position.screenY ?? null });
  // 阅读器不负责保存草稿。未命名、已修改或打开窗口期间正文发生变化的标签应留在编辑区。
  const current = useEditorStore.getState();
  if (tab.path && !document.modified && current.getTabContent(id) === document.content) current.closeTab(id);
  return true;
}

/** 记录拖动时的窗口预览。 */
function snapshotGhost(ghost, width, height) {
  const copy = ghost.cloneNode(true);
  const originals = [ghost, ...ghost.querySelectorAll('*')];
  const copies = [copy, ...copy.querySelectorAll('*')];
  originals.forEach((element, index) => {
    const target = copies[index];
    const style = getComputedStyle(element);
    // 在跨 WebView 传递前固定继承属性和 CSS 变量计算出的实际值。
    for (const property of Array.from(style)) target.style.setProperty(property, style.getPropertyValue(property));
    for (const attribute of [...target.attributes]) {
      if (/^(on|data-)/i.test(attribute.name) || ['id', 'class', 'tabindex', 'title'].includes(attribute.name)) {
        target.removeAttribute(attribute.name);
      }
    }
    target.style.transition = 'none';
    target.style.animation = 'none';
    target.style.visibility = 'visible';
    if (element.tagName === 'IMG') target.src = element.src;
  });
  for (const element of copy.querySelectorAll('script, style, iframe, object, embed, link, input, button')) element.remove();
  // 逻辑方位声明可能覆盖新设置的 top 和 left。先移除两套定位属性，让 24px 阴影留白与实际抓取原点一致。
  for (const property of Array.from(copy.style)) {
    if (/^(inset($|-)|top$|right$|bottom$|left$|margin($|-))/.test(property)) copy.style.removeProperty(property);
  }
  Object.assign(copy.style, {
    position: 'absolute', left: '24px', top: '24px', right: 'auto', bottom: 'auto', margin: '0',
    width: `${width}px`, minWidth: '0', maxWidth: `${width}px`, height: `${height}px`,
    minHeight: '0', maxHeight: `${height}px`, boxSizing: 'border-box',
    transform: 'none', visibility: 'visible', pointerEvents: 'none',
  });
  return copy.outerHTML;
}

/**
 * 生成跨窗口传递的拖拽预览。保留样式快照，并附上无法恢复快照时用于重建卡片的外观数据。
 * @param {HTMLElement} source 提供名称与图标的文件行或标签。
 * @param {string} [name] 覆盖从来源元素提取的名称。
 * @param {HTMLElement} [ghost] 已排版的拖拽节点，默认使用来源元素。
 * @param {object} [geometry] 需要随快照传递的拖拽令牌和几何信息。
 */
export function buildDragPreview(source, name, ghost = source, geometry = {}) {
  const icon = source.querySelector('[class$="-icon"] img, [class$="__icon"] img, img');
  const svg = source.querySelector('[class$="-icon"] svg, [class$="__icon"] svg');
  const style = getComputedStyle(document.documentElement);
  const appearance = getComputedStyle(ghost);
  const width = ghost.offsetWidth || parseFloat(ghost.style.width) || 260;
  const height = ghost.offsetHeight || parseFloat(ghost.style.height) || 36;
  return {
    ...geometry,
    width,
    height,
    markup: snapshotGhost(ghost, width, height),
    appearance: Object.fromEntries(['fontFamily', 'fontSize', 'fontWeight', 'lineHeight',
      'paddingLeft', 'paddingRight', 'gap', 'borderRadius', 'opacity', 'boxShadow']
      .map((key) => [key, appearance[key]])),
    name: name || source.dataset.readerName || source.querySelector('.tabbar__tab-name')?.textContent || source.textContent,
    icon: icon?.src || (svg ? `data:image/svg+xml,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}` : ''),
    background: style.getPropertyValue('--surface').trim() || '#fff',
    color: style.getPropertyValue('--text').trim() || '#2c2c2e',
    border: style.getPropertyValue('--border').trim() || '#e5e5e7',
  };
}

// 启动和取消共用串行队列，确保取消请求也覆盖仍在创建的预览。
let watchQueue = Promise.resolve();
/** 订阅主窗口发来的阅读命令。 */
function watchCommand(command, args) {
  const request = watchQueue.then(() => args === undefined ? invoke(command) : invoke(command, args));
  watchQueue = request.catch(() => {});
  return request;
}

/** 刷新指定文本标签的缓冲，向宿主提交脱离窗口的监听请求和可选预览。非原生环境或无有效标签时返回 false。 */
export async function beginReaderTabDetachWatch(id, preview) {
  if (!window.__TAURI_INTERNALS__) return false;
  const snapshot = getMarkdownDocument(id, true);
  if (!snapshot) return false;
  await watchCommand('begin_reader_tab_detach_watch', { document: snapshot.document, ...(preview ? { preview } : {}) });
  return true;
}

/**
 * 开始监听文件树条目的跨窗口拖拽，保留原始文件或标签。普通拖拽优先传递已打开标签的最新正文。
 * @param {string} path 本地路径。
 * @param {string} name 文件或目录的显示名称。
 * @param {object} preview 跨窗口预览快照。
 * @param {boolean} [shellDrop=false] 为 true 时交由系统文件拖放处理，仅发送文件信息。
 */
export async function beginReaderFileDetachWatch(path, name, preview, shellDrop = false) {
  if (!window.__TAURI_INTERNALS__) return false;
  const store = useEditorStore.getState();
  const existing = !shellDrop && store.tabs.find((tab) => tab.path === path);
  const document = existing ? getMarkdownDocument(existing.id, true)?.document : { id: path, path, name };
  await watchCommand('begin_reader_tab_detach_watch', {
    document: { ...document, keepSource: true }, preview, ...(shellDrop ? { shellDrop } : {}),
  });
  return true;
}

/** 排队取消正在进行的标签或文件脱离监听。非原生环境没有监听任务，返回 false。 */
export async function cancelReaderTabDetachWatch() {
  if (!window.__TAURI_INTERNALS__) return false;
  await watchCommand('cancel_reader_tab_detach_watch');
  return true;
}

/** 在 Windows 原生环境预热拖拽预览窗口，其他平台返回 false。 */
export async function prepareReaderDragPreview() {
  if (!window.__TAURI_INTERNALS__ || !/Windows/i.test(navigator.userAgent)) return false;
  await watchCommand('prepare_drag_preview');
  return true;
}

/**
 * 接收阅读器送回的文档。等待编辑会话恢复完成后优先激活已有标签，避免覆盖编辑区里的新内容。
 * @param {object} document 阅读器传回的快照。已修改或未命名的文档按草稿恢复。
 * @param {Function} openFileFromPath 按路径和文件名重新读取已保存的文档。
 */
export async function receiveReaderDocument(document, openFileFromPath) {
  if (!document) return;
  const { restoreEditorSession } = await import('./editorSession');
  await restoreEditorSession();
  const store = useEditorStore.getState();
  const existing = store.tabs.find((tab) => tab.id === document.id || (document.path && tab.path === document.path));
  if (existing) { store.setActiveTab(existing.id); return; }
  if (document.modified || !document.path) {
    store.restoreRecoveredTab({ ...document, tabId: document.id, content: document.content || '' });
  } else {
    await openFileFromPath(document.path, document.name);
  }
}
