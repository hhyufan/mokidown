import { useTranslation } from 'react-i18next';
import {
  ArrowRightOutlined,
  BranchesOutlined,
  CheckOutlined,
  CloseOutlined,
  DownOutlined,
  EditOutlined,
  EyeOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SearchOutlined,
  UpOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import { label } from './posterLabels';
import './comparisonDemos.scss';

/** 各版本共享标题和任务，局部撤销只改右栏的一段。Git 的中间版本同时是下一组对比的基准。 */
const revisions = {
  head: ['step1', 'firstDraft'],
  index: ['step2', 'firstDraft'],
  worktree: ['step2', 'newDraft'],
};

/** 按内容判定红绿差异，用同一份数据生成左右预览及可回退的位置。 */
function Comparison({ left, right, versions, editable = false, edited = false }) {
  const { t } = useTranslation();
  return (
    <div className="wf-compare">
      {[left, right].map((lines, side) => (
        <div className="wf-revision" key={side}>
          <div className="wf-version">
            <FileIcon extension="md" size={17} />
            guide.md
            <span>{versions[side]}</span>
            {editable && (
              <small>
                {side ? <EditOutlined /> : <EyeOutlined />}
                {t(side ? 'history.editable' : 'reader.readOnly')}
              </small>
            )}
          </div>
          <div className="wf-rendered">
            <h1>{label('guide')}</h1>
            {lines.map((key, i) => (
              <div key={i}>
                <h2>{label(i ? 'publish' : 'setup')}</h2>
                <div className={left[i] === right[i] ? '' : side ? 'added' : 'removed'}>
                  <span>{label(key)}</span>
                  {editable && !side && left[i] !== right[i] && (
                    <i className={i === 1 && !edited ? 'wf-revert' : ''}>
                      <ArrowRightOutlined />
                    </i>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** 从本地历史选中旧稿，按渲染效果检查两处差异，最终只撤销第二处，保留第一处。 */
export function LocalHistory({ step }) {
  const { t } = useTranslation();
  const edited = step === 2;
  if (!step)
    return (
      <div className="wf-timeline">
        <aside>
          <strong>
            <DownOutlined /> {t('history.title')} <ReloadOutlined />
          </strong>
          {['14:36', '11:20', '09:15'].map((time) => (
            <div key={time} className={time === '11:20' ? 'on' : ''}>
              <HistoryOutlined /> {time} <FileIcon extension="md" size={16} />
              guide.md
            </div>
          ))}
        </aside>
        <div className="wf-rendered">
          <h1>{label('guide')}</h1>
          <h2>{label('setup')}</h2>
          {label('step2')}
          <h2>{label('publish')}</h2>
          {label('newDraft')}
        </div>
      </div>
    );
  return (
    <div className="wf-history">
      <div className="wf-compare-title">
        <HistoryOutlined /> {t('history.title')}
        {edited && <span className="wf-edited">{t('history.draftChanged')}</span>}
        <small>{edited ? t('history.applyChanges') : t('history.revertBlock')}</small>
        <CloseOutlined />
        <CheckOutlined className={edited ? 'on' : ''} />
      </div>
      <Comparison
        editable
        edited={edited}
        versions={['11:20', t('history.current')]}
        left={revisions.head}
        right={edited ? revisions.index : revisions.worktree}
      />
    </div>
  );
}

/** 选中同一文件的不同 Git 记录，先查看 HEAD 到暂存区，再核对暂存区到工作区。 */
export function GitChanges({ step, elapsed }) {
  const { t } = useTranslation();
  const index = t('workspaceDiff.index');
  const working = t('workspaceDiff.worktree');
  const staged = step < 2;
  const query = 'guide'.slice(0, Math.max(0, Math.floor((elapsed - 2050) / 210)));
  return (
    <div className="wf-git">
      <aside>
        <strong>
          {t('workspaceDiff.tab')} <small>{query ? 2 : 3}</small>
        </strong>
        <div className="wf-nav">
          <UpOutlined />
          <DownOutlined />
          <SearchOutlined className={step ? 'on' : ''} />
          <ReloadOutlined />
          <FileIcon extension="md" size={18} />
        </div>
        {step > 0 && (
          <div className="wf-query">
            <SearchOutlined />
            {query}
            <u />
          </div>
        )}
        <div className="wf-branch">
          <BranchesOutlined /> main <DownOutlined />
        </div>
        <div className="wf-group">
          <DownOutlined />
          {index}
          <small>1</small>
        </div>
        {['index', 'worktree', 'other'].map((layer, i) =>
          i === 2 && query ? null : (
            <div
              key={layer}
              data-layer={layer}
              className={'wf-file' + (i === (staged ? 0 : 1) ? ' on' : '')}
            >
              <FileIcon extension="md" size={18} />
              {i === 2 ? 'intro.md' : 'guide.md'}
              <em>M</em>
            </div>
          ),
        )}
      </aside>
      <Comparison
        versions={staged ? ['HEAD', index] : [index, working]}
        left={staged ? revisions.head : revisions.index}
        right={staged ? revisions.index : revisions.worktree}
      />
    </div>
  );
}
