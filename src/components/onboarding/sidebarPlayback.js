import { useSidebarPreview } from '@components/layout/sidebar/useSidebarPreview';
import useEditorStore from '@store/useEditorStore';
import i18n from '@/i18n';
import { getDemoDocument } from './demoDocument';

/** 从文件列表进入目录，在项目中展开，再从大纲定位到笔记小节，最后查看最近文档。 */
export function playSidebar(step, { point, done, fast, openNote }, language) {
  const tab = useEditorStore.getState().getActiveTab();
  const collapsed = !useEditorStore.getState().sidebarVisible;
  if (!tab?.tour || (collapsed && (fast || step !== 'sidebar'))) {
    done();
    return;
  }
  const t = i18n.getFixedT(language);
  const folder = t('onboarding.sample.folder');
  const { name, readingName, outlineTitle } = getDemoDocument(language);
  const ideas = t('onboarding.sample.ideas');
  let tabId = tab.id;
  const initial = {
    step,
    tabId,
    view: step === 'recent' ? 'outline' : 'explorer',
    mode: step === 'outline' ? 'project' : 'files',
    heading: outlineTitle,
    folder,
    notes: [name, readingName, ideas],
    recent: [readingName, name, ideas],
    readingName,
    draftName: name,
    inside: step === 'project',
    expanded: step === 'outline',
    rootExpanded: true,
    selected: tab.name,
    interact,
    change,
  };
  const tabButton = '.sidebar:not(.sidebar--hidden) .sidebar__tab';
  const pane = '.sidebar [data-tour-panel]';
  const heading = pane + ' [data-tour-heading]';
  const sequence = {
    sidebar: [[tabButton + '[data-view="explorer"]', { view: 'explorer' }]],
    files: [
      [pane + ' [data-tour-folder]', { inside: true, visited: true }],
      [pane + ' [data-tour-note]', { selected: readingName }],
    ],
    project: [
      [pane + ' .sidebar__mode-toggle', { mode: 'project', inside: false }],
      [pane + ' [data-tour-folder] .project-tree__toggle', { expanded: true }],
    ],
    outline: [
      [tabButton + '[data-view="outline"]', { view: 'outline' }],
      [heading, null],
    ],
    recent: [
      [tabButton + '[data-view="recent"]', { view: 'recent' }],
      [pane + ' [data-tour-return]', { selected: name }],
    ],
  }[step];
  let timer;
  let index = 0;
  let attempts = 0;
  let finished = false;
  let arrival;
  /** 用户主动操作时停止播放，保留当前演示界面。 */
  function interact() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    done();
  }
  /** 仅在当前演示文档上更新私有状态，避免误动切换后的工作区。 */
  function change(patch) {
    if (
      useSidebarPreview.getState().preview?.change !== change ||
      useEditorStore.getState().activeTabId !== tabId
    )
      return;
    if (patch.selected && openNote && [name, readingName].includes(patch.selected)) {
      const next = openNote(patch.selected);
      if (!next) return;
      tabId = next;
    }
    useSidebarPreview.setState(({ preview }) =>
      preview?.change === change ? { preview: { ...preview, ...patch, tabId } } : {},
    );
  }
  /** 等待侧栏完成排版和大纲解析，再把指针送到实际按钮上。 */
  function aim() {
    const [selector] = sequence[index];
    if ((fast ? !document.querySelector(selector) : point(selector) === false) && attempts++ < 18) {
      timer = setTimeout(aim, 80);
      return;
    }
    timer = setTimeout(activate, fast ? 0 : 430);
  }
  /** 短笔记无法产生明显滚动，沿真实跳转标记指向正文标题，延长一次到达高亮。 */
  function revealHeading() {
    const destination =
      '.editor-content__editable-preview:not([data-inactive]) .milkdown-editor .markdown-jump-target';
    const node = document.querySelector(destination);
    if (!node || useEditorStore.getState().activeTabId !== tabId) {
      interact();
      return;
    }
    point(destination, false);
    const tint = getComputedStyle(node).getPropertyValue('--accent-bg');
    arrival = node.animate?.(
      { backgroundColor: ['transparent', tint, tint, 'transparent'], offset: [0, 0.14, 0.8, 1] },
      { duration: 2700 },
    );
    timer = setTimeout(interact, 920);
  }
  /** 目录只打开演示笔记，大纲使用原本的跳转逻辑和行高亮。 */
  function activate() {
    if (useEditorStore.getState().activeTabId !== tabId) {
      interact();
      return;
    }
    const [selector, patch] = sequence[index++];
    // 重播或从最近返回时，先让示例回到开头，再演示从大纲跳到小节的实际滚动。
    if (!fast && step === 'outline' && patch) {
      const preview = document.querySelector(
        '.editor-content__editable-preview:not([data-inactive]) .md-preview--milkdown',
      );
      if (preview) preview.scrollTop = 0;
    }
    if (patch) change(patch);
    else {
      document.querySelector(selector)?.click();
      if (!fast) {
        timer = setTimeout(revealHeading, 380);
        return;
      }
    }
    if (index < sequence.length) timer = setTimeout(aim, fast ? 0 : step === 'outline' ? 920 : 540);
    else timer = setTimeout(collapsed ? fold : interact, fast ? 0 : collapsed ? 900 : 470);
  }

  /** 只在演示期间借用侧栏宽度，保持用户保存的折叠状态不变。 */
  function show() {
    if (useEditorStore.getState().activeTabId !== tabId) return interact();
    useSidebarPreview.setState({ preview: initial });
    timer = setTimeout(aim, fast ? 0 : collapsed ? 320 : 120);
  }
  /** 收起时等抽屉退出再测量气泡。窄屏抽屉覆盖页脚时跳过被遮挡的点击。 */
  function fold() {
    const button = '.footer__toggle-sidebar';
    const rect = document.querySelector(button)?.getBoundingClientRect();
    const visible =
      rect &&
      document
        .elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2)
        ?.closest(button);
    if (visible) point(button);
    timer = setTimeout(
      () => {
        clear();
        timer = setTimeout(interact, 320);
      },
      visible ? 430 : 0,
    );
  }
  /** 暂停、切换步骤或退出时撤销待播放动作和这一帧的高亮。 */
  function clear() {
    clearTimeout(timer);
    arrival?.cancel();
    if (useSidebarPreview.getState().preview?.change === change)
      useSidebarPreview.setState({ preview: null });
  }
  if (collapsed) {
    point('.footer__toggle-sidebar');
    timer = setTimeout(show, 430);
  } else show();
  return clear;
}
