import { installTabStripDrag } from '@/components/layout/tab-bar/tabStripDrag';
import { beginReaderFileDetachWatch, buildDragPreview, cancelReaderTabDetachWatch } from './readerWindows';
import useConfigStore from '@store/useConfigStore';
import { isSafUri, isWebPath } from '@utils/tauriApi';

/**
 * 为标有 data-reader-path 的本地文件行安装拖拽处理，跳过浏览器路径与 SAF 地址。
 * @param {Element} container 文件行所在容器。
 * @param {object} [callbacks] 可监听移动、窗口内释放、结束和原生预览失败。Windows 窗口外的拖动由宿主接管。
 * @returns {Function|undefined} 容器卸载时的清理函数，非原生环境不安装监听。
 */
export function installReaderFileDrag(container, { onMove, onRelease, onEnd, onError } = {}) {
  if (!window.__TAURI_INTERNALS__) return undefined;
  const windows = /Windows/i.test(navigator.userAgent);
  /** 判断指针是否拖出阅读窗口。 */
  const outside = ({ x, y }) => x < 0 || y < 0 || x >= innerWidth || y >= innerHeight;
  const stop = installTabStripDrag(container, {
    nativeTracking: windows,
    preventTextSelection: true,
    selector: '[data-reader-path]',
    /** 取得本次拖动标识。 */
    getId: (row) => row.dataset.readerPath,
    /** 检查文件能否拖出。 */
    canDrag: (row) => !isSafUri(row.dataset.readerPath) && !isWebPath(row.dataset.readerPath),
    /** 同步拖动状态。 */
    onDragChange: (id) => { if (!id) onEnd?.(); },
    /** 更新落点提示。 */
    onDropTarget: () => {},
    /** 同步标签拖影。 */
    onGhost: (path, ghost, source, geometry) => {
      // 只复制图标和文件名，避免徽标与行内操作一并出现在预览里。
      const preview = buildDragPreview(source);
      ghost.className = 'reader-file-ghost moki-drag-ghost';
      ghost.replaceChildren();
      if (preview.icon) {
        const icon = document.createElement('img');
        icon.src = preview.icon;
        icon.alt = '';
        ghost.append(icon);
      }
      const name = document.createElement('span');
      name.textContent = preview.name;
      Object.assign(name.style, { minWidth: 'max-content', flexShrink: '0', overflow: 'visible', textOverflow: 'clip' });
      ghost.append(name);
      const rowStyle = getComputedStyle(source);
      const rowBox = source.getBoundingClientRect();
      Object.assign(ghost.style, {
        width: 'max-content', minWidth: '0', maxWidth: 'none',
        height: `${rowBox.height || 36}px`, position: 'fixed', left: '0', top: '0',
        display: 'flex', alignItems: 'center', gap: '8px', padding: '0 12px', boxSizing: 'border-box',
        margin: '0', fontFamily: rowStyle.fontFamily, fontSize: rowStyle.fontSize,
        fontWeight: rowStyle.fontWeight, lineHeight: rowStyle.lineHeight,
        background: preview.background, color: preview.color, border: `1px solid ${preview.border}`,
        borderRadius: '6px', pointerEvents: 'none', overflow: 'hidden', whiteSpace: 'nowrap',
      });
      if (ghost.firstChild?.tagName === 'IMG') Object.assign(ghost.firstChild.style, { width: '16px', height: '16px', flexShrink: '0' });
      if (!windows) return;
      const shellDrop = source.dataset.readerDirectory === 'true' || useConfigStore.getState().externalFileDrag === 'explorer';
      const floating = buildDragPreview(source, preview.name, ghost, geometry);
      void beginReaderFileDetachWatch(path, preview.name, floating, shellDrop).catch((error) => {
        onError?.(error);
        window.dispatchEvent(new CustomEvent('reader:native-preview-failed', { detail: geometry.token }));
      });
    },
    onMove,
    /** 松开时结束跟踪。 */
    onRelease(gesture) {
      if (outside(gesture)) return true;
      onRelease?.(gesture);
      return true;
    },
    // 指针移出窗口后由 Windows 接管拖拽。
    /** 将文件拆到独立窗口。 */
    onDetach: () => {},
    /** 取消拖动并还原显示。 */
    onDragCancel: () => { if (windows) void cancelReaderTabDetachWatch().catch(console.error); },
  });
  return stop;
}
