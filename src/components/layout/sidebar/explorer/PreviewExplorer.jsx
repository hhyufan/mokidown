import { useTranslation } from 'react-i18next';
import ChevronIcon from '@components/ui/ChevronIcon';
import { VirtualRow } from '@components/ui/Primitives';
import { cn } from '@utils/classNames';
import ExplorerEntryIcon from './ExplorerEntryIcon';
import ExplorerNavigation from './ExplorerNavigation';
import VirtualFileList from './VirtualFileList';

const workspace = 'MokiDown Notes';
const search = { results: [], query: '', open: false };

/** 只构造内存行，不提供可读写的物理路径、拖放或磁盘菜单。 */
function sampleRows({ folder, notes, inside, mode, rootExpanded, expanded }) {
  const project = mode === 'project';
  const rows = [];
  /** 路径只作虚拟行的稳定标识，深度对应原项目树的缩进。 */
  function append(name, depth, is_dir = false, open) {
    rows.push({ name, path: name, depth, is_dir, open });
  }
  if (project) append(workspace, 0, true, rootExpanded);
  if (project && !rootExpanded) return rows;
  if (project || !inside) append(folder, 1, true, expanded);
  if (project ? expanded : inside) {
    for (const name of notes) append(name, 2);
  }
  if (project || !inside) {
    append('README.md', 1);
    append('prices.js', 1);
  }
  return rows;
}

/** 复用侧栏页签、目录导航和虚拟行。所有点击仅作用于导览的内存目录和笔记。 */
export default function PreviewExplorer({ preview }) {
  const { t } = useTranslation();
  const { view, folder, inside, selected, mode, rootExpanded, change } = preview;
  const project = mode === 'project';
  const rows = sampleRows(preview);
  /** 进入演示目录，或通过面包屑回到根目录。 */
  const navigate = (inside) => change({ inside, visited: true });
  /** 点击目录时，文件模式进入下一级，项目模式在原地展开。 */
  const activate = (file) => {
    if (!file.is_dir) change({ selected: file.name });
    else if (!project) navigate(true);
    else change({ [file.depth ? 'expanded' : 'rootExpanded']: !file.open });
  };

  if (view === 'recent') {
    return (
      <div className="sidebar__recent-list">
        {preview.recent.map((name) => (
          <div
            key={name}
            className="sidebar__recent-item"
            data-tour-return={name === preview.draftName || undefined}
            aria-current={name === selected || undefined}
            onClick={() =>
              change({ view: 'explorer', mode: 'files', inside: true, selected: name })
            }
          >
            <span className="sidebar__recent-icon">
              <ExplorerEntryIcon file={{ name }} />
            </span>
            <span className="sidebar__recent-name">{name}</span>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className={cn('file-tree', project && 'project-tree')}>
      <ExplorerNavigation
        preview={preview}
        project={project}
        search={search}
        onParent={() => navigate(false)}
        onExpandSelected={
          project ? () => change({ rootExpanded: true, expanded: true }) : undefined
        }
        canExpandSelected={!rootExpanded || !preview.expanded}
        onCollapseAll={() => change({ rootExpanded: false, expanded: false })}
        canCollapseAll={rootExpanded}
      />
      {!project && (
        <div className="file-tree__breadcrumb">
          <svg
            className="file-tree__breadcrumb-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
          >
            <rect x="2" y="3" width="20" height="14" rx="2" />
            <path d="M8 21h8M12 17v4" />
          </svg>
          <span className="file-tree__breadcrumb-part" onClick={() => navigate(false)}>
            {workspace}
          </span>
          {inside && (
            <>
              <ChevronIcon className="file-tree__breadcrumb-chevron moki-ui-trail" />
              <span className="file-tree__breadcrumb-part">{folder}</span>
            </>
          )}
        </div>
      )}
      <VirtualFileList
        count={rows.length}
        role={project ? 'tree' : 'list'}
        currentFilePath={selected}
        ariaLabel={t(project ? 'sidebar.project.title' : 'sidebar.explorer.title')}
        dataVersion={rows}
        renderRow={(index, metrics) => {
          const file = rows[index];
          const active = selected === file.name;
          const cls = project ? 'project-tree__row' : 'file-tree__item';
          return (
            <VirtualRow
              key={file.name}
              metrics={metrics}
              indent={project ? 8 + file.depth * 16 : undefined}
              className={cn(
                cls,
                !file.depth && 'project-tree__row--root',
                active && cls + '--active',
              )}
              data-tour-folder={file.name === folder || undefined}
              data-tour-note={file.name === preview.readingName || undefined}
              data-path={file.path}
              tabIndex={0}
              role={project ? 'treeitem' : 'listitem'}
              aria-current={active || undefined}
              aria-level={project ? file.depth + 1 : undefined}
              aria-expanded={project ? file.open : undefined}
              onClick={() => activate(file)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  activate(file);
                }
              }}
            >
              {project &&
                (file.is_dir ? (
                  <span className="project-tree__toggle">
                    <ChevronIcon expanded={file.open} />
                  </span>
                ) : (
                  <span className="project-tree__toggle-space" />
                ))}
              <span className={project ? 'project-tree__icon' : 'file-tree__item-icon'}>
                <ExplorerEntryIcon file={file} expanded={project && file.open} />
              </span>
              <span className={project ? 'project-tree__name' : 'file-tree__item-name'}>
                {file.name}
              </span>
            </VirtualRow>
          );
        }}
      />
    </div>
  );
}
