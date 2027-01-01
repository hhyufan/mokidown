import ChangeIndicator from '../../src/components/layout/sidebar/ChangeIndicator';
import { useTranslation } from 'react-i18next';
import {
  BranchesOutlined,
  CheckOutlined,
  CloseOutlined,
  EditOutlined,
  EyeOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SwapOutlined,
} from '../../src/components/ui/icons';
import { Button } from '../../src/components/ui/Controls';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import MarkdownIcon from '../../src/components/ui/MarkdownIcon';
import ChevronIcon from '../../src/components/ui/ChevronIcon';
import { ExplorerIcon } from '../../src/components/layout/sidebar/explorer/ExplorerIcon';
import { ChangeStatus, Highlight } from '../../src/components/layout/sidebar/ChangeDetails';
import HistoryTimeline from '../../src/components/history/HistoryTimeline';
import { formatHistoryBytes } from '../../src/utils/historyFormat';
import { label } from './posterLabels';
import '../../src/components/layout/sidebar/explorer/explorer-navigation.scss';
import '../../src/components/layout/sidebar/workspace-changes.scss';
import '../../src/components/history/comparison-file.scss';
import './comparisonDemos.scss';

const head = ['step1', 'firstDraft'];
const index = ['step2', 'firstDraft'];
const worktree = ['step2', 'newDraft'];

/** 用同一组版本数据构造逐段比对，只有发生变化的行显示标记和回退操作。 */
function Comparison({ left, right, versions, local = false, edited = false }) {
  const { t } = useTranslation();
  const rows = [
    ['guide', 'guide'],
    ['setup', 'setup'],
    [left[0], right[0]],
    ['publish', 'publish'],
    [left[1], right[1]],
  ];
  return (
    <div className="history-diff" inert="">
      <header className="history-diff__bar">
        <span className="history-diff__kind">
          <SwapOutlined />
        </span>
        <span className="history-diff__title">{local ? t('history.title') : 'guide.md'}</span>
        {edited && <span className="history-diff__pending">{t('history.draftChanged')}</span>}
        <div className="history-diff__actions">
          <Button size="small" icon={<CloseOutlined />} />
          {edited && <Button size="small" icon={<CheckOutlined />} />}
          <Button size="small" icon={<HistoryOutlined />} />
        </div>
      </header>
      <div className="history-diff__files history-diff__files--preview">
        {versions.map((version, i) => (
          <div key={i} className="history-diff__file" data-side={i ? 'modified' : 'original'}>
            <FileIcon extension="md" className="comparison-file__icon" size={16} />
            <span className="comparison-file__name history-diff__filename">
              <span className="comparison-file__basename">
                <bdi>guide.md</bdi>
              </span>
            </span>
            {local && !i ? (
              <time>{version}</time>
            ) : (
              <span className="history-diff__version">{version}</span>
            )}
            <span className="history-diff__access" data-editable={!!i}>
              {i ? <EditOutlined /> : <EyeOutlined />}
              {t(i ? 'history.editable' : 'reader.readOnly')}
            </span>
          </div>
        ))}
      </div>
      <div className="history-markdown-diff">
        {rows.map(([a, b], n) => (
          <div key={n} className="history-markdown-diff__row">
            {[a, b].map((key, i) => {
              const tone = i ? 'added' : 'removed';
              return (
                <div className="history-markdown-diff__cell" key={i}>
                  {a !== b && (
                    <>
                      <span className="history-markdown-diff__background" data-kind={tone} />
                      <span className="history-markdown-diff__line">
                        <span className="history-markdown-diff__marker">{i ? '+' : '−'}</span>
                      </span>
                    </>
                  )}
                  <div className="md-preview wf-rendered">
                    {n === 0 ? (
                      <h1>{label(key)}</h1>
                    ) : n % 2 ? (
                      <h2>{label(key)}</h2>
                    ) : (
                      <span className={a === b ? '' : 'history-markdown-word--' + tone}>
                        {label(key)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
            {a !== b && (
              <div className="history-markdown-diff__revert-actions" data-direction="right">
                <button
                  className={
                    'history-markdown-diff__revert' + (local && n === 4 ? ' wf-revert' : '')
                  }
                  type="button"
                >
                  <span className="codicon codicon-arrow-right" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** 在项目底部选中时间线记录，再将旧稿的一段恢复到当前草稿。 */
export function LocalHistory({ step, Header }) {
  const { t } = useTranslation();
  if (step)
    return (
      <div className="wf-history">
        <Comparison
          local
          edited={step === 2}
          versions={['11:20', t('history.current')]}
          left={head}
          right={step === 2 ? index : worktree}
        />
      </div>
    );
  return (
    <div className="wf-timeline" inert="">
      <aside>
        <div className="sidebar__toolbar">
          <span className="sidebar__toolbar-label">{label('project')}</span>
        </div>
        <div className="file-tree__item">
          <ChevronIcon expanded />
          <FileIcon isFolder fileName="Notes" size={18} /> Notes
        </div>
        {['guide.md', 'README.md', 'intro.md'].map((name, i) => (
          <div className={'file-tree__item' + (!i ? ' file-tree__item--active' : '')} key={name}>
            <FileIcon extension="md" size={18} />
            {name}
          </div>
        ))}
        <HistoryTimeline
          expanded
          label={t('history.title')}
          header={
            <>
              <button type="button" className="timeline__toggle">
                <ChevronIcon className="timeline__chevron" expanded />
              </button>
              <span className="timeline__label">{t('history.title')}</span>
              <span className="timeline__count">3</span>
              <button type="button" className="timeline__refresh">
                <ReloadOutlined />
              </button>
            </>
          }
        >
          <ul className="timeline__list">
            {['14:36', '11:20', '09:15'].map((time, i) => (
              <li key={time}>
                <button
                  type="button"
                  className={'timeline__item' + (i === 1 ? ' is-selected' : '')}
                >
                  <span className="timeline__time">{time}</span>
                  <span className="timeline__size">{formatHistoryBytes([1370, 1152, 874][i])}</span>
                </button>
              </li>
            ))}
          </ul>
        </HistoryTimeline>
      </aside>
      <div>
        <Header name="guide.md" />
        <div className="md-preview">
          <h1>{label('guide')}</h1>
          <h2>{label('setup')}</h2>
          {label('step2')}
          <h2>{label('publish')}</h2>
          {label('newDraft')}
        </div>
      </div>
    </div>
  );
}

/** 在与项目相同的导航栏中筛选文件，先检查暂存内容再查看尚未暂存的修改。 */
export function GitChanges({ step, elapsed }) {
  const { t } = useTranslation();
  const staged = step < 2;
  const query = 'guide'.slice(0, Math.max(0, Math.floor((elapsed - 2050) / 210)));
  const stagedLabel = t('workspaceDiff.index');
  /** 用仓库相对路径和图层共同标记选中项。 */
  const file = (layer, name = 'guide.md') => (
    <button
      type="button"
      className="workspace-changes__file workspace-changes__row"
      data-layer={layer}
      data-selected={name === 'guide.md' && (layer === 'index') === staged}
    >
      <FileIcon fileName={name} size={18} />
      <span className="workspace-changes__name">
        <span>
          <Highlight text={name} query={query} />
        </span>
      </span>
      <ChangeStatus code="M" label={t('workspaceDiff.status.modified')} />
    </button>
  );
  return (
    <div className="wf-git" inert="">
      <aside className="sidebar__view workspace-changes">
        <div className="sidebar__toolbar">
          <span className="sidebar__toolbar-label">
            {t('workspaceDiff.tab')}
            <span className="workspace-changes__total">{query ? 2 : 3}</span>
          </span>
        </div>
        <div className="file-tree__nav workspace-changes__nav">
          {['previous', 'next', 'search', 'separator', 'refresh', 'markdown'].map((name) =>
            name === 'separator' ? (
              <span key={name} className="file-tree__nav-sep" />
            ) : (
              <button
                type="button"
                key={name}
                className="file-tree__nav-btn"
                aria-pressed={name === 'search' && !!step}
              >
                {name === 'markdown' ? <MarkdownIcon /> : <ExplorerIcon name={name} />}
              </button>
            ),
          )}
        </div>
        <div
          className={'workspace-changes__search' + (step ? ' workspace-changes__search--open' : '')}
        >
          <div className="workspace-changes__search-clip">
            <div className="workspace-changes__search-bar">
              <ExplorerIcon name="search" />
              <input readOnly value={query} placeholder={t('workspaceDiff.filterFiles')} />
              {query && (
                <button type="button">
                  <CloseOutlined />
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="workspace-changes__controls">
          <button type="button" className="workspace-changes__branch-toggle">
            <ChevronIcon className="workspace-changes__chevron" expanded={false} />
            <BranchesOutlined />
            <span>main</span>
          </button>
          <span className="workspace-changes__repository">
            <FileIcon isFolder fileName="Notes" size={16} />
            <span className="workspace-changes__hint">Notes</span>
          </span>
        </div>
        <div className="workspace-changes__list">
          <ChangeIndicator selectedChange={staged ? 'index' : 'worktree'} query={query} />
          <section className="workspace-changes__group" data-expanded="true">
            <button className="workspace-changes__group-toggle" type="button">
              <ChevronIcon className="workspace-changes__chevron" expanded />
              <span>{stagedLabel}</span>
              <span className="workspace-changes__count">1</span>
            </button>
            <div className="workspace-changes__drawer">
              <div className="workspace-changes__drawer-content">{file('index')}</div>
            </div>
          </section>
          <div className="workspace-changes__worktree">
            {file('worktree')}
            {!query && file('worktree', 'intro.md')}
          </div>
        </div>
      </aside>
      <Comparison
        versions={staged ? ['HEAD', stagedLabel] : [stagedLabel, t('workspaceDiff.worktree')]}
        left={staged ? head : index}
        right={staged ? index : worktree}
      />
    </div>
  );
}
