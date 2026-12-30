/**
 * 在源码对比分隔处挂载操作箭头，按修改侧行坐标跟随滚动和布局变化。
 * 调用 update 替换操作列表，调用 dispose 移除箭头层并注销监听。
 */
export function mountHistorySourceArrows(container, modifiedEditor) {
  const layer = container.ownerDocument.createElement('div');
  layer.className = 'history-diff__source-arrows';
  container.append(layer);
  let arrows = [];
  let frame = 0;

  /** 按差异位置重排恢复箭头。 */
  const layout = () => {
    frame = 0;
    const host = container.getBoundingClientRect();
    const pane = modifiedEditor.getContainerDomNode().getBoundingClientRect();
    const split = pane.left - host.left;
    const scroll = modifiedEditor.getScrollTop();
    const arrowSize = parseFloat(
      getComputedStyle(layer).getPropertyValue('--history-source-arrow-size'),
    );
    layer.style.setProperty('--history-source-split', `${split}px`);
    for (const { button, line, after } of arrows) {
      const offset = after
        ? line
          ? modifiedEditor.getBottomForLineNumber(line)
          : 0
        : modifiedEditor.getTopForLineNumber(line);
      const top = pane.top - host.top + offset - scroll;
      button.style.top = `${top}px`;
      button.hidden = !pane.width || top + arrowSize <= 0 || top >= host.height;
    }
  };
  /** 将重排合并到下一帧。 */
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(layout);
  };
  const listeners = [
    modifiedEditor.onDidScrollChange(schedule),
    modifiedEditor.onDidLayoutChange(schedule),
    modifiedEditor.onDidContentSizeChange(schedule),
  ];

  return {
    /** 用最新编辑范围刷新箭头。 */
    update(entries) {
      arrows = entries.map((entry) => {
        const button = layer.ownerDocument.createElement('button');
        button.type = 'button';
        button.className = 'history-diff__source-arrow';
        button.dataset.direction = entry.direction;
        button.title = entry.label;
        button.setAttribute('aria-label', entry.label);
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', entry.run);
        const icon = layer.ownerDocument.createElement('span');
        icon.className = `codicon codicon-arrow-${entry.direction}`;
        icon.setAttribute('aria-hidden', 'true');
        button.append(icon);
        return { ...entry, button };
      });
      layer.replaceChildren(...arrows.map(({ button }) => button));
      schedule();
    },
    /** 移除控件和监听。 */
    dispose() {
      if (frame) cancelAnimationFrame(frame);
      listeners.forEach((listener) => listener.dispose());
      layer.remove();
    },
  };
}
