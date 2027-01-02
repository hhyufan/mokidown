import { wash } from './demoTimeline';

const paragraph = '.editor-content__editable-preview:not([data-inactive]) .milkdown-editor > p';
const toggle = '[data-tour="toolbar"]';
export const brush = '.ft--show[data-tour-toolbar] .ft__color-wrap > button';
const preset = '.ft__color-panel [data-preset="' + wash.id + '"]';
const collapse = '.ft--show[data-tour-toolbar] .ft__btn--collapse';

/** 将真实的文本选区随箭头从左向右展开。只在示例的纯文本段落上开始拖选。 */
function textRange(text) {
  const node = document.querySelector(paragraph)?.firstChild;
  if (node?.nodeType !== Node.TEXT_NODE) return;
  const from = node.data.indexOf(text);
  if (from < 0) return;
  const range = document.createRange();
  range.setStart(node, from);
  range.setEnd(node, from + text.length);
  return range;
}

/** 第一幕只点标签栏的开关，让整条工具栏保留在屏幕上供查看。 */
export function openToolbar({ point, fast, done }, valid) {
  let timer;
  let retries = 0;
  /** 重播时留一帧给上次的工具栏收起，避免同时切换两次。 */
  function aim() {
    const button = document.querySelector(toggle);
    if (!valid()) return done();
    if (!button && retries++ < 30) {
      timer = setTimeout(aim, 80);
      return;
    }
    if (!button || button.getAttribute('aria-pressed') === 'true') return done();
    if (!fast) point(toggle);
    timer = setTimeout(
      () => {
        if (valid() && button.isConnected && button.getAttribute('aria-pressed') === 'false')
          button.click();
        timer = setTimeout(done, fast ? 0 : 560);
      },
      fast ? 0 : 430,
    );
  }
  timer = setTimeout(aim, fast ? 0 : 220);
  return () => clearTimeout(timer);
}

/** 和手动操作走同一个工具栏与 Milkdown 标记命令。动画不直接插入标记。 */
export function playWash(text, { point, done }, { valid, spotlight, commit, fold }) {
  let timer;
  let frame;
  let range;
  let attempts = 0;
  let finished = false;
  /** 让用户随时接手，失去示例所有权后不再动工具栏或选区。 */
  function finish() {
    if (finished) return;
    finished = true;
    if (valid()) fold();
    done();
  }
  /** 从最近一次真实布局取坐标，控件尚未挂载时有限重试。 */
  function after(delay, action) {
    timer = setTimeout(() => {
      if (!valid()) return finish();
      if (action() !== false) return;
      if (++attempts < 36) after(65, action);
      else finish();
    }, delay);
  }
  /** 指针抵达再调用控件，双击 W 时不触发延迟的单击复用颜色。 */
  function press(selector, next, twice = false) {
    const button = document.querySelector(selector);
    if (!button || !point(selector, twice ? 'double' : true)) return false;
    after(twice ? 610 : 430, () => {
      if (!button.isConnected || button.disabled) return finish();
      if (selector === preset && document.getSelection()?.toString() !== text) return finish();
      if (twice) button.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      else button.click();
      next();
    });
  }
  /** 先收起选区让底色露出来，再指向右端的收起按钮。 */
  function reveal() {
    if (!commit()) return finish();
    const line = document.querySelector(paragraph);
    if (line) document.getSelection()?.collapse(line, line.childNodes.length);
    after(420, () => {
      point(paragraph + ' .moki-text-color', false);
      after(900, closeToolbar);
    });
  }
  /** 收起后等最后一次点击的涟漪播完，再交给导览翻页。 */
  function foldToolbar() {
    return press(collapse, () => after(580, finish));
  }
  /** 窄窗口下工具栏可以横向滚动。先把收起按钮滑进可见区域再点击。 */
  function closeToolbar() {
    const bar = document.querySelector('.ft--show[data-tour-toolbar]');
    if (bar && bar.scrollLeft + bar.clientWidth < bar.scrollWidth - 1) {
      bar.scrollTo({ left: bar.scrollWidth, behavior: 'smooth' });
      after(460, foldToolbar);
      return;
    }
    return foldToolbar();
  }
  /** 双击前讲解 W，选色时跟随色板，工具栏收起后让出正文。 */
  function showBrush() {
    if (!document.querySelector(brush)) return false;
    spotlight(true);
    after(1050, () => press(brush, () => after(770, () => press(preset, reveal)), true));
  }
  /** 选区与指针共用 420ms 的缓入缓出。 */
  function drag() {
    const node = range.startContainer;
    if (!node.isConnected) return finish();
    node.parentElement.closest('.milkdown-editor').focus({ preventScroll: true });
    const box = range.getBoundingClientRect();
    point({ left: box.right, top: box.top, height: box.height, drag: true }, false);
    const started = performance.now();
    const from = range.startOffset;
    /** 通过浏览器的真实选区同步 ProseMirror，避免多画一层假高亮。 */
    function extend(now) {
      if (!node.isConnected || !valid()) return finish();
      const t = Math.max(0, Math.min(1, (now - started) / 420));
      const size = Math.round((text.length * (1 - Math.cos(t * Math.PI))) / 2);
      document.getSelection().setBaseAndExtent(node, from, node, from + size);
      if (t < 1) frame = requestAnimationFrame(extend);
      else after(460, showBrush);
    }
    frame = requestAnimationFrame(extend);
  }
  after(220, () => {
    const bar = document.querySelector('.ft[data-tour-toolbar]');
    if (bar) bar.scrollLeft = 0;
    range = textRange(text);
    if (!range) return false;
    point(range.getBoundingClientRect());
    after(430, drag);
  });
  return () => {
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    if (!finished && valid()) fold();
  };
}
