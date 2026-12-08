import { useLayoutEffect } from 'react';

// 知识树的折叠箭头也在这里：它要一块和壁纸严格对位的底色来切断参考线，
// 否则铺出来的是一块与底图错位的实色小方块，看着像箭头压着树枝。
// 任务列表面板同理：它与面包屑下拉保持一致。条目上的关闭按钮在标题行里、
// 背景透明，不压线，所以不需要对位底图。
// 两套 toast 也走同一套重绘壁纸（叠加一层淡白），因此同样需要这里的坐标。
export const MONACO_POPUPS = [
  '.monaco-editor .find-widget',
  '.monaco-editor .findOptionsWidget',
  '.suggest-widget',
  '.suggest-details-container .suggest-details',
  '.parameter-hints-widget',
  '.monaco-hover',
  '.monaco-editor .rename-box',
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
const POPUPS = `.notif, .ant-notification-notice, .ant-message-notice-content, .app--mobile .sidebar, .editor-scroll-edges, .note-legend, .note-mark-color-panel, .knowledge-tree__header, .footer__dropdown, .sort-dropdown, .search-dropdown__panel, .search-dropdown__scope-menu, .titlebar__search .ant-select-dropdown, .ant-popover-inner, .ant-select-dropdown, .ant-dropdown-menu, .ant-picker-panel-container, .ft, .ft__heading-panel, .ft__table-panel, .ft__color-panel, .monaco-color-popover, .moki-color-picker__popover, .moki-color-picker__hud, .ant-modal-content, .editor-content__run, .monaco-context-menu, .moki-tree__chevron, .task-panel, .milkdown-media-tools, .milkdown-media-preview-editor, .ant-tooltip-inner, .ant-tooltip-arrow, .md-preview__task-checkbox, .preview-wallpaper, .moki-math-completion, .moki-math-preview--inline, .moki-math-preview__arrow, .language-picker .list-wrapper, .snapshot-modal, ${MONACO_SURFACES}`;
const POSITIONERS =
  '.ant-dropdown, .ant-picker-dropdown, .ant-popover, .ant-tooltip, .diff-hidden-lines-widget, .moki-math-completion-anchor, .language-picker';

function findSurfaces(node, selector) {
  if (!(node instanceof Element)) return [];
  const matches = node.firstElementChild ? [...node.querySelectorAll(selector)] : [];
  if (node.matches(selector)) matches.push(node);
  return matches;
}

function trackMonacoSurfaces() {
  const surfaces = new Set();
  const discover = (node) => {
    for (const surface of findSurfaces(node, MONACO_SURFACES)) {
      surface.classList.add('moki-monaco-surface');
      surfaces.add(surface);
    }
  };
  const observer = new MutationObserver((records) => {
    for (const record of records) record.addedNodes.forEach(discover);
    for (const surface of surfaces) {
      if (!surface.isConnected) {
        surface.classList.remove('moki-monaco-surface');
        surfaces.delete(surface);
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  discover(document.body);
  return () => {
    observer.disconnect();
    for (const surface of surfaces) surface.classList.remove('moki-monaco-surface');
  };
}

// Portal popups need the same image, cover dimensions and viewport coordinates
// as the workspace. Explicit coordinates also work inside transformed antd
// containers, where background-attachment: fixed uses a different origin.
export function useBackgroundSurfaces({ enabled, imageUrl, opacity, workspaceSelector = '.app' }) {
  useLayoutEffect(() => {
    if (!enabled || !imageUrl) return trackMonacoSurfaces();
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
    const set = (el, name, value) => {
      if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value);
    };
    set(root, '--moki-background-image', `url(${JSON.stringify(imageUrl)})`);
    const sync = () => {
      // The workspace wallpaper already covers the viewport in CSS. Coordinates
      // are only needed for popups that copy a slice of it.
      if (!popups.size) return;
      // Read every rectangle before writing any style to avoid repeated forced
      // layout. Workspace geometry stays cached while only a popup moves.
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
    const follow = () => {
      if (!anyRunning()) {
        following = false;
        return;
      }
      following = true;
      sync();
      schedule();
    };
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
      // ResizeObserver runs before paint; keep the first visible frame aligned.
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
    const observePosition = (element) => {
      if (positions.has(element)) return;
      positions.add(element);
      positionObserver.observe(element, {
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden'],
      });
    };
    const discover = (node) => {
      const matches = findSurfaces(node, POPUPS);
      for (const popup of matches) {
        if (!popups.has(popup)) {
          popups.add(popup);
          if (popup.matches(MONACO_SURFACES)) popup.classList.add('moki-monaco-surface');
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
          // Ant Design positions a portal wrapper rather than its inner card.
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
      // Discover synchronously before paint, not one animation frame later.
      // 移除同样要同步：上面那条消失后，剩下的卡片位置变了但尺寸没变，
      // ResizeObserver 不会响，不同步它们就会带着旧切片一起上移。
      if (changed || removed) sync();
      if (!following) follow();
    });
    observer.observe(document.body, { childList: true, subtree: true });
    resize.observe(workspace);
    discover(document.body);
    const scroll = ({ target }) => {
      const workspaceMoved =
        target === document ||
        (target instanceof Element && target !== workspace && target.contains(workspace));
      const popupMoved =
        target instanceof Element &&
        [...popups].some((popup) => target !== popup && target.contains(popup));
      // Scrolling editor text or a card's own list does not move the card.
      if (!workspaceMoved && !popupMoved) return;
      workspaceDirty ||= workspaceMoved;
      schedule();
    };
    document.addEventListener('scroll', scroll, true);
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
        popup.classList.remove('moki-monaco-surface');
      }
    };
  }, [enabled, imageUrl, workspaceSelector]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (enabled) root.style.setProperty('--moki-background-opacity', String(opacity));
    return () => root.style.removeProperty('--moki-background-opacity');
  }, [enabled, opacity]);
}
