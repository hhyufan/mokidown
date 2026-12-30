import MilkdownTooltips from '@components/editor/MilkdownTooltips';

/** 将文件提示锚定到可见内容边缘。 */
function anchorAtContentEdge(row, list) {
  const { top, height } = row.getBoundingClientRect();
  const content = list.closest('.sidebar__content') ?? list;
  return { left: content.getBoundingClientRect().right, top, width: 0, height };
}

/** 在文件列表上委托悬停提示，纵向跟随目标行，横向固定在侧栏内容区右侧。 */
export default function SidebarFileTooltips({ listRef }) {
  return (
    <MilkdownTooltips
      rootRef={listRef}
      targetSelector="[data-moki-tooltip]"
      placement="right"
      getAnchorRect={anchorAtContentEdge}
      mouseEnterDelay={500}
    />
  );
}
