import { OutlineRow } from '@components/ui/Primitives';
import WindowedList from '@components/ui/WindowedList';
import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Tooltip } from '@components/ui';
import { useMarkdownAnalysis } from '@hooks/useMarkdownAnalysis';
import { useMarkdownJumpFeedback } from '@hooks/useMarkdownJumpFeedback';
import { useOutlineJumpWhenReady } from '@hooks/useOutlineJumpWhenReady';
import { outlineRows, remapOutlineCollapse, resolveOutlineItem } from '@utils/markdownOutline';
import useConfigStore from '@store/useConfigStore';
import MokiStatusEmpty from '@components/moki/MokiStatusEmpty';
import ChevronIcon from '@components/ui/ChevronIcon';
import './outline.scss';

const WINDOW_THRESHOLD = 240;
// 字号 13px、行高 1.5、上下各 3px。标题和列表均为单行省略。
const ROW_HEIGHT = 13 * 1.5 + 6;
const noChildren = new Map();
const expanded = {};

/** 索引只在同一份大纲中有效。渲染新窗口前先迁移，避免旧索引短暂隐藏其他分支。 */
function useOutlineCollapse(tabId, items) {
  const [snapshot, setSnapshot] = useState(null);
  /** 保存当前大纲偏好。 */
  const save = useCallback((indices) => {
    setSnapshot(Object.keys(indices).length ? { tabId, items, indices } : null);
  }, [tabId, items]);
  let collapsed = snapshot?.indices ?? expanded;
  if (snapshot && (snapshot.tabId !== tabId || snapshot.items !== items)) {
    collapsed = snapshot.tabId === tabId
      ? remapOutlineCollapse(snapshot.items, items, collapsed)
      : expanded;
    save(collapsed);
  }
  return [collapsed, save];
}

/** 将相邻条目归入同组。 */
function groupRows(rows, minLevel) {
  const children = new Map();
  for (const row of rows) {
    if (!children.has(row.parent)) children.set(row.parent, []);
    children.get(row.parent).push(row);
  }
  return groupChildren(children.get(undefined) ?? [], children, minLevel);
}

/** 按标题层级组织下级条目。 */
function groupChildren(rows, children, minLevel) {
  const groups = [];
  for (const row of rows) {
    const { item } = row;
    const branch = children.get(row.index);
    const drawer = branch ? groupChildren(branch, children, minLevel) : null;
    if (item.type === 'heading') {
      groups.push({ heading: row, depth: item.level - minLevel + (item.indent ?? 0), drawer });
      continue;
    }
    const depth = Math.max(0, item.parentLevel - minLevel + 1) + item.indent;
    const tag = item.type === 'list-ordered' ? 'ol' : 'ul';
    const last = groups.at(-1);
    if (!drawer && last?.tag === tag && last.depth === depth && !last.drawer) last.rows.push(row);
    else groups.push({ tag, depth, rows: [row], drawer });
  }
  return groups;
}

/**
 * Markdown 大纲视图。
 *
 * 解析当前缓冲区中的标题与列表层级，支持折叠、展开以及与编辑区/预览区的
 * 双向跳转联动。
 */
function OutlineView({ activeTabId, content, refresh, tourHeading }) {
  const { t } = useTranslation();
  const cascade = useConfigStore((s) => s.markdownTaskCascade !== false);
  const showJump = useMarkdownJumpFeedback(activeTabId);
  const { value: items, pending } = useMarkdownAnalysis(activeTabId, content, 'outline');
  const destination = tourHeading != null && (items.find((item) => item.type === 'heading' && item.text === tourHeading)
    ?? items.findLast((item) => item.type === 'heading'));
  const [collapsed, setCollapsed] = useOutlineCollapse(activeTabId, items);
  /** 打开标题对应的文档位置。 */
  const navigate = useCallback(({ item, previous }) => {
    const target = resolveOutlineItem(item, previous, items);
    if (!target) return;
    window.dispatchEvent(
      new CustomEvent('outline:jump', { detail: { ...target, tabId: activeTabId } }),
    );
  }, [activeTabId, items]);
  const requestJump = useOutlineJumpWhenReady(
    { tabId: activeTabId, content, pending, refresh }, navigate,
  );

  const minLevel = useMemo(() => {
    let min = Infinity;
    for (const item of items) {
      if (item.type === 'heading') min = Math.min(min, item.level);
      if (min === 1) break;
    }
    return Number.isFinite(min) ? min : 1;
  }, [items]);

  // 短大纲保留原有抽屉动画。长大纲先剔除隐藏行，再按原文索引渲染视口，
  // 这样视口从折叠分支中间开始时也能保留缩进、任务状态和跳转行号。
  const windowed = items.length > WINDOW_THRESHOLD;
  const collapsedRows = windowed ? collapsed : null;
  const rows = useMemo(() => outlineRows(items, collapsedRows ?? {}), [items, collapsedRows]);
  const visibleRows = useMemo(() => windowed ? rows.filter((row) => !row.hidden) : rows, [rows, windowed]);
  const groups = useMemo(() => windowed ? [] : groupRows(rows, minLevel), [rows, minLevel, windowed]);

  // 监听工具栏发出的全局折叠/展开事件。
  useEffect(() => {
    /** 收起全部大纲分组。 */
    const handleCollapseAll = () => {
      const next = {};
      rows.forEach(({ index, canCollapse }) => {
        if (canCollapse) next[index] = true;
      });
      setCollapsed(next);
    };
    /** 展开全部大纲分组。 */
    const handleExpandAll = () => setCollapsed({});

    window.addEventListener('outline:collapseAll', handleCollapseAll);
    window.addEventListener('outline:expandAll', handleExpandAll);
    return () => {
      window.removeEventListener('outline:collapseAll', handleCollapseAll);
      window.removeEventListener('outline:expandAll', handleExpandAll);
    };
  }, [rows, setCollapsed]);

  /** 切换单个分组的展开状态。 */
  function toggleCollapse(idx) {
    const next = { ...collapsed };
    if (next[idx]) delete next[idx];
    else next[idx] = true;
    setCollapsed(next);
  }

  /** 绘制展开控制按钮。 */
  function renderToggle(index) {
    return (
      <button
        type="button"
        className="outline__toggle"
        aria-expanded={!collapsed[index]}
        aria-label={t(collapsed[index] ? 'editor.expandSection' : 'editor.collapseSection')}
        onClick={(event) => {
          event.stopPropagation();
          toggleCollapse(index);
        }}
      >
        <ChevronIcon expanded={!collapsed[index]} />
      </button>
    );
  }

  /** 跳转到选中的标题。 */
  function jump(event, item) {
    showJump(event.currentTarget, { scroll: false });
    requestJump({ item, previous: items });
  }

  /** 渲染大纲的折叠容器。 */
  function renderDrawer(drawer, index) {
    if (!drawer) return null;
    const closed = Boolean(collapsed[index]);
    return (
      <div className="outline__drawer" data-expanded={!closed} aria-hidden={closed || undefined}>
        <div className="outline__drawer-content" inert={closed ? '' : undefined}>
          {renderGroups(drawer)}
        </div>
      </div>
    );
  }

  if (!activeTabId) {
    return (
      <MokiStatusEmpty
        title={t('empty.outlineNoFile.title')}
        hint={t('empty.outlineNoFile.hint')}
      />
    );
  }
  if (items.length === 0) {
    return <div data-startup-pending={pending ? '' : undefined}>
      <MokiStatusEmpty title={t('empty.outline.title')} hint={t('empty.outline.hint')} />
    </div>;
  }

  /** 递归绘制标题分组。 */
  function renderGroups(groups) {
    return groups.map(({ heading, tag: List, depth, rows: entries, drawer }) => {
      if (heading) {
        const { item, index, canCollapse } = heading;
        const Heading = `h${item.level}`;
        return (
          <Fragment key={index}>
            <OutlineRow
              className="outline__item outline__item--heading"
              depth={depth}
              onClick={(event) => jump(event, item)}
            >
              {canCollapse ? renderToggle(index) : <span />}
              <Heading className="outline__heading">
                <Tooltip title={item.text} placement="top" mouseEnterDelay={0.3}>
                  <button type="button" className="outline__jump" data-tour-heading={item === destination || undefined}>
                    <span className="outline__label"><span className="outline__text">{item.text}</span></span>
                  </button>
                </Tooltip>
              </Heading>
              <span className="outline__heading-level" aria-hidden="true">
                H{item.level}
              </span>
            </OutlineRow>
            {renderDrawer(drawer, index)}
          </Fragment>
        );
      }
      return (
        <Fragment key={entries[0].index}>
          <OutlineRow as={List} className="outline__list" depth={depth}>
            {entries.map(({ item, index, canCollapse }) => {
              const taskState =
                item.taskState == null
                  ? undefined
                  : cascade
                    ? item.taskState
                    : String(item.checked);
              return (
                <li
                  key={index}
                  className={`outline__item outline__item--${item.type}`}
                  value={item.order}
                  data-outline-nested={item.indent > 0 || undefined}
                  data-task-state={taskState}
                  onClick={(event) => jump(event, item)}
                >
                  {canCollapse && renderToggle(index)}
                  <Tooltip title={item.text || undefined} placement="top" mouseEnterDelay={0.3}>
                    <button
                      type="button"
                      className="outline__jump"
                      aria-label={
                        item.text
                          ? undefined
                          : t(taskState == null ? 'sidebar.outline.listItem' : 'toolbar.taskList')
                      }
                    >
                      {taskState != null && (
                        <span
                          className="md-preview__task-checkbox"
                          role="checkbox"
                          aria-checked={taskState}
                          aria-disabled="true"
                          aria-label={t('toolbar.taskList')}
                        />
                      )}
                      <span className="outline__label"><span className="outline__text">{item.text || '\u00a0'}</span></span>
                    </button>
                  </Tooltip>
                </li>
              );
            })}
          </OutlineRow>
          {renderDrawer(drawer, entries[0].index)}
        </Fragment>
      );
    });
  }

  if (windowed) {
    return (
      <WindowedList
        className="outline"
        data-startup-pending={pending ? '' : undefined}
        count={visibleRows.length}
        rowHeight={ROW_HEIGHT}
      >
        {(start, end) => renderGroups(groupChildren(visibleRows.slice(start, end), noChildren, minLevel))}
      </WindowedList>
    );
  }
  return <div className="outline" data-startup-pending={pending ? '' : undefined}>{renderGroups(groups)}</div>;
}

export default OutlineView;
