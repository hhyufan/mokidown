import { brush } from './toolbarPlayback';
import { outputToolsAvailable } from '@utils/consoleSupport';

const preview = '.editor-content__editable-preview:not([data-inactive]) .milkdown-editor';

// 先看所见即所得，再看同一份原文和分栏。进入分栏后底部模式切换按钮会隐藏。
export const stops = [
  { id: 'writing', selector: preview + ' > h1', side: 'bottom', waitForCue: true },
  {
    id: 'toolbar',
    selector: '[data-tour="toolbar"]',
    panel: '.ft--show[data-tour-toolbar]',
    side: 'bottom',
  },
  { id: 'wash', selector: brush, side: 'bottom', waitForCue: true },
  { id: 'tasks', selector: preview + ' > ul', side: 'right', waitForCue: true },
  { id: 'mode', selector: '.footer__mode-toggle', side: 'top', key: 'togglePreview' },
  { id: 'split', selector: '[data-tour="split"]', side: 'bottom' },
  {
    id: 'terminal',
    selector: '[data-tour="terminal"]',
    panel: '.output-console[data-tour-tool="terminal"]',
    side: 'bottom',
  },
  {
    id: 'console',
    selector: '[data-tour="console"], #output-tab, [data-tour="terminal"]',
    panel: '.output-console[data-tour-tool="console"]',
    side: 'bottom',
  },
  {
    id: 'sidebar',
    selector: '.sidebar:not(.sidebar--hidden) .sidebar__tabs, .footer__toggle-sidebar',
    side: 'right',
    key: 'toggleSidebar',
  },
  ...['files', 'project', 'outline', 'recent'].map((id) => ({
    id,
    selector: '.sidebar:not(.sidebar--hidden) [data-tour-panel="' + id + '"]',
    // 文件切换时留出页首，大纲跳转时让出正文中部的高亮标题。
    side: id === 'outline' ? 'right' : 'bottom',
  })),
  { id: 'search', selector: '.titlebar__search', side: 'bottom', key: 'search', waitForCue: true },
  { id: 'status', selector: '.footer--workspace .footer__right', side: 'top' },
  { id: 'theme', selector: '.sidebar:not(.sidebar--hidden) [data-tour="theme"]', side: 'top' },
  {
    id: 'settings',
    selector: '.sidebar:not(.sidebar--hidden) [data-tour="settings"]',
    side: 'top',
    key: 'openSettings',
  },
  { id: 'preferences', selector: '.settings-nav', side: 'bottom' },
];

/** 被收起、被滚动容器裁掉或属于后台标签的控件不占用导览步骤。 */
export function findAnchor(step) {
  if (step.panel) {
    const panel = findAnchor({ selector: step.panel });
    if (panel) return panel;
  }
  for (const element of document.querySelectorAll(step.selector)) {
    if (
      element.closest('[hidden], [inert], [data-inactive]') ||
      getComputedStyle(element).visibility === 'hidden'
    )
      continue;
    const rect = element.getBoundingClientRect();
    if (!rect.width || !rect.height) continue;
    if (
      rect.top < -1 ||
      rect.bottom > innerHeight + 1 ||
      rect.left < -1 ||
      rect.right > innerWidth + 1
    )
      continue;
    return element;
  }
}

/** 箭头落在实时控件、首行或目标文本上。不会模拟用户点击。 */
export function pointerTarget(action, click = true) {
  const selectors = {
    search: '.titlebar__search > input',
    content: '.search-dropdown__modes [role="radio"]:last-of-type',
    start: preview + ' > p',
    check: preview + ' .md-preview__task-checkbox',
    mode: '.footer__mode-toggle',
    split: '[data-tour="split"]',
  };
  const node = document.querySelector(selectors[action] ?? action);
  if (!node) return null;
  const box = node.getBoundingClientRect();
  if (!box.width || !box.height) return null;
  return {
    x: box.left + (action === 'start' ? 5 : action === 'search' ? 18 : box.width / 2),
    y: box.top + box.height / 2,
    click,
  };
}

/** 根据当前行末字的真实排版绘制演示插入点，不移动系统焦点或用户选区。 */
export function typingCaret() {
  const block = document.querySelector(preview)?.lastElementChild;
  if (!block) return null;
  const range = document.createRange();
  range.selectNodeContents(block);
  const tail = Array.from(range.getClientRects()).findLast((rect) => rect.width > 0);
  if (!tail) return null;
  return { left: tail.right + 1, top: tail.top, height: tail.height, width: 2 };
}

/** 标题和第一段一起框选。清单单独讲解，宽屏把气泡放右侧，短窗口放上方。 */
function writingArea(heading, bubble, tasks) {
  const area = heading.getBoundingClientRect();
  const end = tasks
    ? area
    : (heading.parentElement.querySelector(':scope > p')?.getBoundingClientRect() ?? area);
  const sideBySide = tasks && innerWidth - area.left > bubble.width + 380;
  return {
    left: area.left,
    top: area.top,
    right: sideBySide ? area.left + 340 : area.right,
    bottom: Math.min(end.bottom, innerHeight - 36),
  };
}

/** 搜索面板向下展开，色板通常在按钮上方。高亮框和气泡为入口与面板同时留出空间。 */
export function targetArea(step, anchor, bounds) {
  if (['writing', 'tasks'].includes(step.id))
    return writingArea(anchor, bounds, step.id === 'tasks');
  const area = anchor.getBoundingClientRect();
  if (step.id !== 'search' && step.id !== 'wash') return area;
  const panel = (
    step.id === 'wash'
      ? document.querySelector('.ft__color-panel')
      : anchor.querySelector('.search-dropdown__panel')
  )?.getBoundingClientRect();
  if (!panel) return area;
  return {
    includesPanel: true,
    left: Math.min(area.left, panel.left),
    right: Math.max(area.right, panel.right),
    top: Math.min(area.top, panel.top),
    bottom: Math.max(area.bottom, panel.bottom),
  };
}

/** 演示的面板轮流挂载，按工作区实际可展示的功能计算顺序。 */
export function visibleSteps(demo, step, keep, sidebar) {
  return stops.filter((item) => {
    if (demo) {
      if (['writing', 'toolbar', 'wash', 'tasks', 'mode', 'split'].includes(item.id)) return true;
      if (['files', 'project', 'outline', 'recent'].includes(item.id))
        return (
          sidebar &&
          !!document
            .querySelector('.sidebar:not(.sidebar--hidden) .sidebar__tabs')
            ?.getClientRects().length
        );
      if (item.id === 'console') return outputToolsAvailable('split', { name: 'tour.md' });
      if (!sidebar && ['theme', 'settings', 'preferences'].includes(item.id)) return false;
      if (item.id === 'preferences')
        return !!findAnchor(item) || !!findAnchor(stops.find((s) => s.id === 'settings'));
    }
    // 用户可能在框内删掉标题或改变视图，保留本步说明且不要抢回输入焦点。
    return (!demo && item === step && keep) || !!findAnchor(item);
  });
}
