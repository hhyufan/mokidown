import { layout } from '@components/ui/layout';
import { useMemo, useRef, useState } from 'react';
import { Button, Tooltip } from '@components/ui';
import {
  ApartmentOutlined, PlusOutlined,
  ZoomInOutlined, ZoomOutOutlined, OneToOneOutlined, CloseCircleOutlined,
  VerticalAlignTopOutlined,
} from '@components/ui/icons';
import { useTranslation } from 'react-i18next';
import useEditorStore from '@store/useEditorStore';
import useConfigStore from '@store/useConfigStore';
import { useEditorBufferSnapshot } from '../../hooks/useEditorBufferContent';
import { useDocumentScrollState } from '@hooks/useDocumentScrollState';
import { getBuffer, setBuffer } from '@utils/editorBuffer';
import { editTreeSource, flattenTree, parseTreeText } from '@utils/mgtree';
import { useEditorContextMenu } from '@hooks/useEditorContextMenu';
import EditorContextMenu from './EditorContextMenu';
import { useHotkeys } from '@hooks/useHotkeys';
import { formatKeybinding } from '@utils/keybinding';
import { editingShortcutOf } from '@utils/basicEditingShortcuts';
import TreeView, { InlineTreeTitle, TreeNodeRow, TreeControls } from './TreeView';
import TreeNodeEditor from './TreeNodeEditor';
import TreeJumpEditor from './TreeJumpEditor';
import './tree-editor.scss';

/** 读取已展开的树节点。 */
function readExpanded(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    return Array.isArray(saved) ? saved.filter((key) => typeof key === 'string') : [];
  } catch { return []; }
}

/** 从标签页缓冲区解析知识树。按源码版本校验节点操作，避免标题、跳转或增删操作覆盖尚未同步的修改。 */
export default function TreeEditor({ className = '', onAutoSave, onSourceChange, tabId: documentId }) {
  const { keybindingOf } = useHotkeys();
  const { t } = useTranslation();
  const tabId = useEditorStore((s) => documentId ?? s.activeTabId);
  const tab = useEditorStore((s) => s.tabs.find((item) => item.id === tabId));
  const fontSize = useConfigStore((s) => s.previewFontSize || s.fontSize || 14);
  const { content: source, refresh } = useEditorBufferSnapshot(tabId, tab?.content || '', 100);
  const nodes = useMemo(() => parseTreeText(source), [source]);
  const flat = useMemo(() => flattenTree(nodes), [nodes]);
  const storageKey = `mokidown-tree-expanded:${tab?.path || tabId}`;
  const [expanded, setExpanded] = useState(() => readExpanded(storageKey));
  const [editing, setEditing] = useState(null);
  const [jumpEditing, setJumpEditing] = useState(null);
  const [editSize, setEditSize] = useState(null);
  const titleRefs = useRef(new Map());
  const lastWrite = useRef(null);
  const [zoom, setZoom] = useState(1);
  const [showTop, setShowTop] = useState(false);
  const scrollRef = useRef(null);
  useDocumentScrollState(scrollRef, tabId, 'tree');
  const { menu, openMenu, closeMenu } = useEditorContextMenu(`${tabId}:${source}`);

  /** 持久化新的展开集合。 */
  const updateExpanded = (keys) => {
    setExpanded(keys);
    try { localStorage.setItem(storageKey, JSON.stringify(keys)); } catch { /* 存储不可用时仍保留当前展开状态。 */ }
  };

  /** 提交树结构修改。 */
  const commit = (operation, expectedSource = source) => {
    // 源码侧还有未同步的输入时拒绝旧行操作，避免覆盖新正文。
    const current = getBuffer(tabId, tab?.content || '');
    if (current !== expectedSource) { setEditing(null); return; }
    const next = editTreeSource(current, operation);
    if (next === current) return;
    if (!onSourceChange?.(next)) setBuffer(tabId, next);
    refresh();
    lastWrite.current = { tabId, source: next };
    useEditorStore.getState().markTabDirty(tabId, true);
    useEditorStore.getState().setCharacterCount(next.length);
    onAutoSave?.();
    return next;
  };

  /** 进入节点标题编辑。 */
  const startEdit = (node) => {
    const title = titleRefs.current.get(node.key);
    setEditSize(title ? { width: title.offsetWidth, height: title.offsetHeight } : null);
    setEditing(node.key);
  };

  /** 保存当前节点文字。 */
  const saveEdit = (node, title) => {
    const cleanTitle = title.trim();
    if (cleanTitle) {
      // 跳转操作符、序号和空白只归源码管理，标题编辑器只改标题。
      const suffix = node.jumpLanguage ? node.originalText.slice(node.title.length) : '';
      commit({ type: 'rename', node, value: cleanTitle + suffix });
    }
    setEditing(null);
  };
  /** 记录节点的跳转目标。 */
  const saveJump = (node, suffix) => {
    const current = getBuffer(tabId, tab?.content || '');
    // 提交跳转设置前，标题失焦会先保存。允许合并这次本地写入，仍需拦截外部改动。
    if (current !== source && (lastWrite.current?.tabId !== tabId || lastWrite.current.source !== current)) return false;
    const latest = flattenTree(parseTreeText(current)).find((item) => item.lineIndex === node.lineIndex);
    if (!latest) return false;
    const value = latest.title + (suffix ? ` ${suffix}` : '');
    if (value === latest.originalText) return true;
    return commit({ type: 'rename', node: latest, value }, current) !== undefined;
  };

  /** 插入新的树节点。 */
  const addNode = (parent) => {
    const next = commit({ type: 'add', node: parent, value: t('tree.newNode') });
    if (next === undefined) return;
    const updated = flattenTree(parseTreeText(next));
    const index = parent ? updated.findIndex((item) => item.lineIndex === parent.lineIndex) : -1;
    const newNode = parent ? flattenTree([updated[index]]).at(-1) : updated.at(-1);
    const addedLine = newNode.lineIndex;
    updateExpanded([...new Set([
      ...expanded.map((key) => {
        const line = Number(key.slice(5));
        return line >= addedLine ? `line-${line + 1}` : key;
      }), ...(parent ? [parent.key] : []),
    ])]);
    // 插入点原有的行和新行共用行号，不应拿旧节点的尺寸初始化编辑框。
    setEditSize(null);
    setEditing(newNode.key);
  };

  /** 删除指定节点。 */
  const deleteNode = (node) => {
    const next = commit({ type: 'delete', node });
    if (next === undefined) return;
    const last = flattenTree([node]).at(-1).lineIndex;
    const count = last - node.lineIndex + 1;
    updateExpanded(expanded.flatMap((key) => {
      const line = Number(key.slice(5));
      if (line >= node.lineIndex && line <= last) return [];
      return [line > last ? `line-${line - count}` : key];
    }));
    setEditing(null);
  };

  /** 按节点生成上下文菜单。 */
  const handleContextMenu = (event, node = null) => {
    if (event.target.closest('input, textarea, [contenteditable="true"]')) return;
    /** 构造节点菜单项。 */
    const item = (key, run, extra = {}) => ({ key, label: t(`tree.${key}`), run, ...extra });
    /** 附加对应的快捷键提示。 */
    const binding = (id) => ({ keybinding: keybindingOf(id), shortcut: formatKeybinding(keybindingOf(id)) });
    const items = node
      ? [
          {
            key: 'copy',
            label: t('editor.menu.copy'),
            ...editingShortcutOf('copy'),
            /** 复制节点原始内容。 */
            run: () => navigator.clipboard.writeText(node.originalText),
          },
          { key: 's1', separator: true },
          item('editNode', () => startEdit(node), binding('treeEdit')),
          item('addChild', () => addNode(node), binding('treeAdd')),
          { key: 's2', separator: true },
          item('deleteNode', () => deleteNode(node), { ...binding('treeDelete'), danger: true }),
        ]
      : [
          item('addRoot', () => addNode(null), binding('treeAdd')),
          { key: 's1', separator: true },
          item('expandAll', () =>
            updateExpanded(flat.filter((node) => node.children.length).map((node) => node.key)),
          ),
          item('collapseAll', () => updateExpanded([])),
          { key: 's2', separator: true },
          {
            key: 'copyAll',
            label: t('editor.menu.copyAll'),
            /** 复制树文档源码。 */
            run: () => navigator.clipboard.writeText(source),
          },
        ];
    openMenu(event, items, 'tree');
  };

  /** 为节点操作附加提示。 */
  const action = (name, icon, onClick, extra = {}) => (
    <Tooltip title={t(`tree.${name}`)}>
      <Button type="text" size="small" aria-label={t(`tree.${name}`)} icon={icon} onClick={onClick} {...extra} />
    </Tooltip>
  );

  /** 绘制节点标题编辑区。 */
  const renderTitle = (node) => (
        <TreeNodeRow node={node} actions={renderActions(node)} reference={<TreeJumpEditor node={node}
          open={jumpEditing?.tabId === tabId && jumpEditing.key === node.key}
          onOpenChange={(open) => setJumpEditing((previous) => open ? { tabId, key: node.key }
            : previous?.tabId === tabId && previous.key === node.key ? null : previous)}
          onApply={(suffix) => saveJump(node, suffix)} />}
          onContextMenu={(event) => handleContextMenu(event, node)}>
          {editing === node.key ? (
            <TreeNodeEditor key={node.key} source={node.title} size={editSize}
              onSave={(title) => saveEdit(node, title)} onCancel={() => setEditing(null)} />
          ) : (
            <Tooltip title={t('tree.editHint')} placement="top" mouseEnterDelay={0.3}>
              <button type="button" className="moki-tree__title"
                ref={(element) => { if (element) titleRefs.current.set(node.key, element); else titleRefs.current.delete(node.key); }}
                onClick={(event) => { event.stopPropagation(); startEdit(node); }}>
                <InlineTreeTitle title={node.title || t('tree.newNode')} />
              </button>
            </Tooltip>
          )}
        </TreeNodeRow>
  );
  /** 生成节点行的操作入口。 */
  const renderActions = (node) => editing !== node.key && (
            <span className="moki-tree__actions" onClick={(event) => event.stopPropagation()}>
              {action('addChild', <PlusOutlined />, () => addNode(node))}
              {action('deleteNode', <CloseCircleOutlined />, () => deleteNode(node), { danger: true })}
            </span>
          );

  return (
    <section className={`moki-tree ${className}`} aria-label={t('tree.title')} {...layout.variable('--tree-font-size', fontSize + 'px')} onContextMenu={(event) => handleContextMenu(event)}>
      <EditorContextMenu menu={menu} onClose={closeMenu} />
      <div className="moki-tree__toolbar">
        <div className="moki-tree__tools">
          {action('addRoot', <PlusOutlined />, () => addNode(null), { className: 'moki-tree__add' })}
          <span className="moki-tree__separator" />
          {action('zoomIn', <ZoomInOutlined />, () => setZoom((z) => Math.min(3, z + 0.2)), { disabled: zoom >= 3 })}
          {action('zoomOut', <ZoomOutOutlined />, () => setZoom((z) => Math.max(0.5, z - 0.2)), { disabled: zoom <= 0.5 })}
          {action('resetZoom', <OneToOneOutlined />, () => setZoom(1))}
          <span className="moki-tree__zoom">{Math.round(zoom * 100)}%</span>
        </div>
        <span className="moki-tree__count"><ApartmentOutlined />{t('tree.nodeCount', { count: flat.length })}</span>
        <TreeControls onExpandAll={() => updateExpanded(flat.filter((node) => node.children.length).map((node) => node.key))}
          onCollapseAll={() => updateExpanded([])} />
      </div>
      <div className="moki-tree__scroll" ref={scrollRef} onScroll={(event) => setShowTop(event.currentTarget.scrollTop > 240)}>
        {nodes.length ? (
          <div className="moki-tree__canvas" {...layout.zoom(zoom)}>
            <TreeView nodes={nodes} expandedKeys={expanded} onExpand={updateExpanded}
              renderTitle={renderTitle} />
          </div>
        ) : (
          <div className="moki-tree__empty">
            <ApartmentOutlined /><strong>{t('tree.empty')}</strong><p>{t('tree.emptyHint')}</p>
            <Button onClick={() => addNode(null)} icon={<PlusOutlined />}>{t('tree.addRoot')}</Button>
          </div>
        )}
      </div>
      <div className="moki-tree__hint">{t('tree.hint', { shortcut: formatKeybinding(keybindingOf('markdownInlineCode')) })}</div>
      {showTop && <Tooltip title={t('tree.backToTop')}><button className="moki-tree__top" type="button" aria-label={t('tree.backToTop')}
        onClick={() => scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' })}><VerticalAlignTopOutlined /></button></Tooltip>}
    </section>
  );
}
