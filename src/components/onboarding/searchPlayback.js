import { useSearchPreview } from '@store/useSearchPreview';

/** 在真实全局搜索中先按文件名查找，再切换为正文。只检索示例，用户接手后立即停止代输。 */
export function playSearch(tabId, { name, searchText }, { point, done, fast, spotlight }) {
  let timer;
  const frames = [{ delay: 70, point: 'search' }];
  /** 模式切换时清空上一条查询，等分段开关滑到位再输入。 */
  function type(mode, text) {
    frames.push({ delay: 430, mode, query: '' });
    let query = '';
    for (const char of text) {
      query += char;
      frames.push({ delay: query === char ? 360 : 145, mode, query });
    }
  }
  type('files', name.replace(/\.md$/, ''));
  frames.push({ delay: 700, point: 'content' });
  type('content', searchText);
  let index = fast ? frames.length - 1 : 0;

  /** 点击输入框或其他搜索控件后，撤掉临时状态，保留用户正在进行的操作。 */
  function clear() {
    clearTimeout(timer);
    if (useSearchPreview.getState().preview?.tabId === tabId)
      useSearchPreview.setState({ preview: null });
  }
  /** 交互接管只影响当前搜索，不让导览更改焦点或继续输入。 */
  function interact() {
    clear();
    done();
  }
  /** 用逐帧查询驱动原有的匹配、高亮、结果行号与分段滑块。 */
  function tick() {
    if (!useSearchPreview.getState().preview && document.querySelector('.search-dropdown--open')) {
      done();
      return;
    }
    const frame = frames[index++];
    if (frame.point) point(frame.point);
    else {
      const opening = !useSearchPreview.getState().preview;
      useSearchPreview.setState({
        preview: { tabId, mode: frame.mode, query: frame.query, interact },
      });
      // 指针点开下拉框后再量第一次位置，第一字输入前就能看到讲解。
      if (opening) spotlight?.(true);
    }
    if (index < frames.length) timer = setTimeout(tick, frames[index].delay);
    else if (fast) done();
    else timer = setTimeout(done, 480);
  }
  // 重播时先让上一轮的临时下拉框卸载，再由 tick 判断用户有没有打开自己的搜索。
  timer = setTimeout(tick, fast ? 0 : frames[index].delay);
  return clear;
}
