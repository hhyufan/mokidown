import { useLayoutEffect } from 'react';

export const MONACO_POPUPS = [
  '.monaco-editor .editor-widget:not(.suggest-details-container)',
  '.monaco-editor .find-widget',
  '.monaco-editor .findOptionsWidget',
  '.suggest-widget',
  '.suggest-details-container .suggest-details',
  '.parameter-hints-widget',
  '.monaco-hover',
  '.monaco-editor.rename-box',
  '.peekview-widget',
  '.monaco-editor .zone-widget .marker-widget',
  '.monaco-editor .post-edit-widget',
  '.monaco-editor .inline-completions-hints-widget',
  '.monaco-editor .editor-widget .message',
  '.standalone-colorpicker-container',
  '.inspect-tokens-widget',
  '.monaco-menu-container',
  '.action-widget',
  '.quick-input-widget',
].join(', ');
const MONACO_SURFACES = `${MONACO_POPUPS}, .monaco-editor .diff-hidden-lines > .center`;
// 统一识别带壁纸的浮层并计算取样位置。标准控件无需重复声明样式，
// 自定义浮层可用 data-moki-surface 标记，内部列表继承外层背景。
const PANELS = [
  '[data-moki-surface]', 'dialog', '[popover]', '.cm-tooltip:not(.cm-completionInfo)',
  '.moki-ui-notification-notice', '.moki-ui-message-notice-content', '.moki-ui-popover-inner',
  '.moki-ui-select-dropdown', '.moki-ui-dropdown-menu', '.moki-ui-picker-panel-container',
  '.moki-ui-modal-content', '.moki-ui-tooltip-inner',
  '.notif', '.note-mark-color-panel', '.knowledge-tree__header', '.footer__dropdown',
  '.sort-dropdown', '.search-dropdown__panel', '.search-dropdown__scope-menu',
  '.ft', '.ft__heading-panel', '.ft__table-panel', '.ft__color-panel',
  '.monaco-color-popover', '.moki-color-picker__popover', '.moki-color-picker__hud',
  '.editor-content__run', '.monaco-context-menu', '.task-panel', '.milkdown-media-tools',
  '.milkdown-media-preview-editor', '.md-preview__task-checkbox',
  '.language-picker .list-wrapper', '.snapshot-modal', '.plugin-drawers > .agent-drawer', MONACO_SURFACES,
].join(', ');
const ROLES = ['menu', 'listbox', 'dialog', 'alertdialog', 'tooltip', 'toolbar']
  .map(role => '[role="' + role + '"]').join(', ');
const CONTROLS = PANELS + ', ' + ROLES;
// 箭头、缩放预览和遮罩由伪元素或单独的缩放层绘制背景。
const POSITION_ONLY = [
  '.app--mobile .sidebar', '.editor-scroll-edges', '.note-legend',
  '.moki-ui-tooltip-arrow', '.moki-tour__arrow', '.preview-wallpaper',
  '.moki-math-preview--inline', '.moki-math-preview__arrow',
].join(', ');
const POPUPS = CONTROLS + ', ' + POSITION_ONLY;
const POSITIONERS =
  '.moki-ui-dropdown, .moki-ui-picker-dropdown, .moki-ui-popover, .moki-ui-tooltip, .diff-hidden-lines-widget, .moki-math-completion-anchor, .language-picker';

/** 收集需要贴合壁纸的界面元素。 */
function findSurfaces(node, selector) {
  if (!(node instanceof Element)) return [];
  const matches = node.firstElementChild ? [...node.querySelectorAll(selector)] : [];
  // 先标记根浮层，再判断同批插入的内层菜单是否已经有背景。
  if (node.matches(selector)) matches.unshift(node);
  return matches;
}

/** 标记受管理的背景区域。 */
function markSurface(surface) {
  if (surface.matches(POSITION_ONLY)) return true;
  const automatic = !surface.matches(PANELS);
  if (automatic) {
    // 弹窗外壳只负责焦点和定位。即使开启壁纸，图片预览遮罩仍应透出当前文档。
    if (surface.matches('.moki-ui-modal, .moki-ui-image-preview') || surface.closest('.cm-editor .cm-content, .monaco-list')
      || !['absolute', 'fixed'].includes(getComputedStyle(surface).position)
      || surface.parentElement?.closest(PANELS + ', [data-moki-popup-surface]')) return false;
  }
  surface.setAttribute('data-moki-popup-surface', automatic ? 'auto' : '');
  if (surface.matches(MONACO_SURFACES)) surface.classList.add('moki-monaco-surface');
  return true;
}

/** 撤销区域背景标记。 */
function unmarkSurface(surface) {
  surface.removeAttribute('data-moki-popup-surface');
  surface.classList.remove('moki-monaco-surface');
}

/** 跟踪普通面板的挂载和移除。 */
function trackPlainSurfaces() {
  const surfaces = new Set();
  /** 查找新增子树中的背景区域。 */
  const discover = (node) => {
    for (const surface of findSurfaces(node, CONTROLS)) {
      if (markSurface(surface)) surfaces.add(surface);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(discover);
    for (const surface of surfaces) {
      if (!surface.isConnected) {
        unmarkSurface(surface);
        surfaces.delete(surface);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  discover(document.body);
  return () => {
    observer.disconnect();
    for (const surface of surfaces) unmarkSurface(surface);
  };
}

// 传送到根节点的弹窗与工作区共用壁纸、覆盖尺寸和视口坐标。
// 显式传递位置，避免变换后的容器改变固定背景的坐标原点。
/** 让独立浮层与工作区背景保持对齐。 */
export function useBackgroundSurfaces({ enabled, imageUrl, opacity, workspaceSelector = '.app' }) {
  useLayoutEffect(() => {
    if (!enabled || !imageUrl) return trackPlainSurfaces();
    const root = document.documentElement;
    const workspace = document.querySelector(workspaceSelector);
    if (!workspace) return undefined;
    const popups = new Set();
    const taskRows = new Map();
    const positions = new Set();
    const writtenStyles = new WeakMap();
    const image = new Image();
    let frame = null;
    let workspaceDirty = true;
    /** 只在样式值变化时写入。 */
    const set = (el, name, value) => {
      if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
    };
    set(root, '--moki-background-image', `url(${JSON.stringify(imageUrl)})`);
    /** 换算浮层相对工作区的背景坐标。 */
    const sync = () => {
      // 工作区背景已由 CSS 覆盖整个视口，只有需要复制局部背景的弹窗才需计算坐标。
      if (!popups.size) return;
      // 先集中读取几何信息再写样式，避免反复触发布局。仅弹窗移动时复用工作区的测量结果。
      const rect = workspaceDirty ? workspace.getBoundingClientRect() : null;
      const boxes = [];
      for (const popup of popups) {
        if (popup.isConnected) boxes.push([popup, popup.getBoundingClientRect()]);
      }
      if (rect && image.naturalWidth && image.naturalHeight) {
        const scale = Math.max(rect.width / image.naturalWidth, rect.height / image.naturalHeight);
        const width = image.naturalWidth * scale,
          height = image.naturalHeight * scale;
        set(root, '--moki-background-size', `${width}px ${height}px`);
        set(root, '--moki-background-width', `${width}px`);
        set(root, '--moki-background-height', `${height}px`);
        set(root, '--moki-background-x', `${rect.left + (rect.width - width) / 2}px`);
        set(root, '--moki-background-y', `${rect.top + (rect.height - height) / 2}px`);
      }
      workspaceDirty = false;
      for (const [popup, box] of boxes) {
        set(popup, '--moki-popup-x', `${box.left}px`);
        set(popup, '--moki-popup-y', `${box.top}px`);
        writtenStyles.set(popup, popup.getAttribute('style'));
      }
    };
    // 逐帧跟随：transform 动画不触发布局，ResizeObserver 收不到，而壁纸锚在
    // 世界坐标上——卡片滑到哪，窗口就该跟到哪；否则动画期间看起来是背景在滑，
    // 而不是卡片从静止的壁纸上滑过去。只在确有动画在跑时开这个小循环，停下即收。
    /** 检查是否还有进行中的动画。 */
    const anyRunning = () => {
      for (const popup of popups) {
        if (popup.isConnected && popup.getAnimations().some((a) => a.playState === 'running'))
          return true;
      }
      for (const element of positions) {
        if (element.isConnected && element.getAnimations().some((a) => a.playState === 'running'))
          return true;
      }
      return false;
    };
    let following = false;
    /** 动画期间逐帧跟踪位置。 */
    const follow = () => {
      if (!anyRunning()) {
        following = false;
        return;
      }
      following = true;
      sync();
      schedule();
    };
    /** 合并同一帧的背景同步。 */
    const schedule = () => {
      if (frame !== null) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        sync();
        if (following) follow();
      });
    };
    const resize = new ResizeObserver((entries) => {
      if (entries.some(({ target }) => target === workspace)) workspaceDirty = true;
      // 在尺寸观察回调中完成校准，保证首次绘制时背景就已对齐。
      sync();
      if (!following) follow();
    });
    const positionObserver = new MutationObserver((records) => {
      if (
        records.some(
          (record) =>
            record.attributeName !== 'style' ||
            record.target.getAttribute('style') !== writtenStyles.get(record.target),
        )
      ) {
        sync();
        if (!following) follow();
      }
    });
    /** 监听目标的布局变化。 */
    const observePosition = (element) => {
      if (positions.has(element)) return;
      positions.add(element);
      positionObserver.observe(element, {
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
    };
    /** 发现动态挂载的弹窗。 */
    const discover = (node) => {
      const matches = findSurfaces(node, POPUPS);
      for (const popup of matches) {
        if (!popups.has(popup) && markSurface(popup)) {
          popups.add(popup);
          resize.observe(popup);
          if (popup.matches('.note-legend') && popup.parentElement) {
            resize.observe(popup.parentElement);
          }
          if (popup.matches('.md-preview__task-checkbox')) {
            const row = popup.closest('li');
            if (row) {
              taskRows.set(popup, row);
              resize.observe(row);
            }
          }
          observePosition(popup);
          // 弹窗位置由外层定位容器决定。
          for (
            let parent = popup.parentElement;
            parent && parent !== document.body;
            parent = parent.parentElement
          ) {
            if (parent.matches(POSITIONERS)) observePosition(parent);
          }
        }
      }
      return matches.length > 0;
    };
    const observer = new MutationObserver((records) => {
      let changed = false;
      for (const record of records) {
        for (const node of record.addedNodes) changed = discover(node) || changed;
      }
      let removed = false;
      for (const popup of popups) {
        if (popup.isConnected) continue;
        popups.delete(popup);
        unmarkSurface(popup);
        resize.unobserve(popup);
        const row = taskRows.get(popup);
        if (row) {
          taskRows.delete(popup);
          if (!row.isConnected || !row.querySelector('.md-preview__task-checkbox'))
            resize.unobserve(row);
        }
        removed = true;
      }
      if (removed) {
        positionObserver.disconnect();
        positions.clear();
        for (const popup of popups) {
          observePosition(popup);
          for (
            let parent = popup.parentElement;
            parent && parent !== document.body;
            parent = parent.parentElement
          ) {
            if (parent.matches(POSITIONERS)) observePosition(parent);
          }
        }
      }
      // 在浏览器绘制前找到新增的浮层，避免背景延迟一帧。
      // 移除同样要同步：上面那条消失后，剩下的卡片位置变了但尺寸没变，
      // ResizeObserver 不会响，不同步它们就会带着旧切片一起上移。
      if (changed || removed) sync();
      if (!following) follow();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    resize.observe(workspace);
    discover(document.body);
    /** 滚动时同步局部背景。 */
    const scroll = ({ target }) => {
      const workspaceMoved =
        target === document ||
        (target instanceof Element && target !== workspace && target.contains(workspace));
      const popupMoved =
        target instanceof Element &&
        [...popups].some((popup) => target !== popup && target.contains(popup));
      // 在编辑区或卡片内部滚动列表不会移动卡片本身。
      if (!workspaceMoved && !popupMoved) return;
      workspaceDirty ||= workspaceMoved;
      schedule();
    };
    document.addEventListener('scroll', scroll, true);
    /** 壁纸解码后重算显示范围。 */
    image.onload = () => {
      workspaceDirty = true;
      sync();
    };
    image.src = imageUrl;
    sync();
    return () => {
      observer.disconnect();
      positionObserver.disconnect();
      resize.disconnect();
      image.onload = null;
      if (frame !== null) cancelAnimationFrame(frame);
      document.removeEventListener('scroll', scroll, true);
      for (const name of ['image', 'size', 'width', 'height', 'x', 'y'])
        root.style.removeProperty(`--moki-background-${name}`);
      for (const popup of popups) {
        popup.style.removeProperty('--moki-popup-x');
        popup.style.removeProperty('--moki-popup-y');
        unmarkSurface(popup);
      }
    };
  }, [enabled, imageUrl, workspaceSelector]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (enabled) root.style.setProperty('--moki-background-opacity', String(opacity));
    return () => root.style.removeProperty('--moki-background-opacity');
  }, [enabled, opacity]);
}
