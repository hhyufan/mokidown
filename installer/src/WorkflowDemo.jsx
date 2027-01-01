import ChevronIcon from '../../src/components/ui/ChevronIcon';
import { Segmented } from '../../src/components/ui/Controls';
import { Select } from '../../src/components/ui/Fields';
import { Highlight } from '../../src/components/layout/sidebar/ChangeDetails';
import '../../src/components/layout/title-bar/search-dropdown.scss';
import '../../src/components/layout/sidebar/explorer/project-explorer.scss';
import '../../src/assets/styles/rename-input.scss';
import ConsoleIcon from '../../src/components/editor/ConsoleIcon';
import '../../src/components/editor/output-console.scss';
import SnapshotDemo from './SnapshotDemo';
import useDemoClock from './useDemoClock';
import useDemoComplete from './useDemoComplete';
import { RunBlock, Outline, Tasks, HtmlBlock, TaskList } from './EditingDemos';
import { label } from './posterLabels';
import {
  ArrowRightOutlined,
  FolderOpenOutlined,
  EnterOutlined,
  FontSizeOutlined,
  RightOutlined,
  SearchOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import { LocalHistory, GitChanges } from './ComparisonDemos';
import { PluginDemo, Shortcut } from './SettingsDemos';
import PickerDemo from './PickerDemo';
import i18n from '../../src/i18n';
import '../../src/components/ui/segmented-switch.scss';
import '../../src/components/editor/inline-completion-toolbar.scss';
import './workflows.css';

/** 演示使用固定的本地数据，避免安装时访问工作区、终端和网络。 */
function Flow({ step, elapsed }) {
  const end = label(step === 2 ? 'archive' : 'publish');
  const names = [label('draft'), label('review'), end];
  const edge = 'B --> C[' + end + ']';
  const typed = edge.slice(0, Math.max(0, Math.floor((elapsed - 400) / 105)));
  return (
    <div className="wf-flow">
      <div className="wf-flow-code">
        <span>{label('code')} · Markdown</span>
        <code>
          <b>{'```mermaid'}</b>
          <br />
          flowchart LR
          <br />
          A[<i>{names[0]}</i>] --&gt; B[<i>{names[1]}</i>]<br />
          {step === 0 ? (
            typed
          ) : (
            <>
              B --&gt; C[<i className="wf-highlight">{end}</i>]
            </>
          )}
          <u />
          <br />
          {'```'}
        </code>
      </div>
      <div className="wf-graph">
        <span>{label('live')}</span>
        <div className="wf-nodes">
          {names.slice(0, step === 0 ? 2 : 3).map((name, index) => (
            <div key={name}>
              {index > 0 && <ArrowRightOutlined />}
              <strong>{name}</strong>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** 用同一个函数展示建议、采纳后排版及可导出的代码卡片。 */
function Snippet({ step, caret = false }) {
  return (
    <code className="wf-code">
      <span>
        <b>export function</b> <i>total</i>(items: <em>number[]</em>) {'{'}
      </span>
      <span>
        {'  '}
        <b>let</b> sum = <em>0</em>;
      </span>
      {step === 0 ? (
        <span>
          {'  '}
          <u />
        </span>
      ) : (
        <>
          <span className={step === 1 ? 'wf-ghost' : ''}>
            {'  '}
            <b>for</b> (<b>const</b> item <b>of</b> items) {'{'}
          </span>
          <span className={step === 1 ? 'wf-ghost' : ''}>{'    '}sum += item;</span>
          <span className={step === 1 ? 'wf-ghost' : ''}>
            {'  }'}
            {caret && step === 2 && <u />}
          </span>
        </>
      )}
      <span>
        {'  '}
        <b>return</b> sum;
      </span>
      <span>{'}'}</span>
    </code>
  );
}

/** 建议阶段保留编辑器的快捷操作，再显示应用后的完整代码。 */
function Suggest({ step }) {
  return (
    <div className="wf-suggest">
      <Snippet step={step} caret />
      {step === 1 && (
        <div className="moki-completion-toolbar" inert="">
          {[
            ['accept', 'Tab'],
            ['retry', 'Alt+\\'],
            ['dismiss', 'Esc'],
          ].map(([action, key]) => (
            <button type="button" key={key} aria-current={action === 'accept'}>
              {i18n.t(`ai.${action}`)}
              <kbd>{key}</kbd>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 展示跨文件检索、命中高亮和键盘定位。 */
function Find({ step, elapsed }) {
  const content = elapsed >= 420;
  const query = label('query').slice(0, Math.max(0, Math.floor((elapsed - 530) / 155)));

  if (step === 2) {
    const [before, after] = label('hit2').split(query);
    return (
      <div className="wf-match">
        <div className="wf-line">
          Notes <RightOutlined /> docs <RightOutlined /> editor.md <small>{label('row')} 21</small>
        </div>
        <code>
          <small>20</small>
          <br />
          <small>21</small>
          <b>## </b>
          {before}
          <mark>{query}</mark>
          {after}
          <br />
          <small>22</small>
          <br />
          <small>23</small>
          <i>console.log</i>(<em>'MokiDown'</em>);
        </code>
      </div>
    );
  }
  return (
    <div className="wf-search search-dropdown" inert="">
      <div className="wf-query">
        <SearchOutlined />
        {query}
        <u />
        <kbd>Ctrl+P</kbd>
      </div>
      <div className="search-dropdown__panel">
        <div className="search-dropdown__toolbar">
          <Segmented
            className="search-dropdown__modes"
            value={content ? 'content' : 'files'}
            options={[
              { value: 'files', label: i18n.t('search.fileTab') },
              { value: 'content', label: i18n.t('search.contentTab') },
            ]}
          />
          <Select
            className="search-dropdown__scope"
            size="small"
            value="project"
            options={[{ label: i18n.t('search.project'), value: 'project' }]}
            suffixIcon={<ChevronIcon className="search-dropdown__scope-arrow" />}
          />
          <button type="button">
            <FontSizeOutlined />
          </button>
          <button type="button">
            <FolderOpenOutlined />
          </button>
        </div>
        {query && (
          <>
            <div className="search-dropdown__context">
              {label('hits')}
              <span className="search-dropdown__root">C:\Notes</span>
            </div>
            <div className="search-dropdown__results">
              {['README.md', 'docs/editor.md', 'docs/media.md'].map((path, i) => {
                const line = label('hit' + (i + 1));
                return (
                  <div key={path} className="search-dropdown__item" aria-selected={step === i}>
                    <FileIcon extension="md" size={18} />
                    <div className="search-dropdown__info">
                      <div className="search-dropdown__name">
                        <span className="search-dropdown__filename">{path.split('/').at(-1)}</span>
                        <span className="search-dropdown__line">
                          {14 + i * 7}:{Math.max(1, line.indexOf(query) + 1)}
                        </span>
                      </div>
                      <div className="search-dropdown__path">{path}</div>
                      <div className="search-dropdown__preview">
                        <Highlight text={line} query={query} />
                      </div>
                    </div>
                    <EnterOutlined className="search-dropdown__enter" />
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** 在底部终端传入参数，再回到命令提示符。 */
function Shell({ step, elapsed }) {
  return (
    <div className="wf-terminal">
      <code>
        <b>const</b> name = process.argv[<em>2</em>];
        <br />
        console.<i>log</i>(<em>'Hello, '</em> + name + <em>'!'</em>);
      </code>
      <div className="output-console" inert="">
        <header className="output-console__header">
          <div className="output-console__tabs">
            <button type="button" aria-selected="true">
              <ConsoleIcon type="terminal" />
              {i18n.t('terminal.title')}
            </button>
            <button type="button">
              <ConsoleIcon type="console" />
              {i18n.t('console.title')}
            </button>
            <button type="button">
              <svg
                className="problems__severity problems__severity--2"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
              >
                <path d="m10 2 8 15H2Z" />
                <path d="M10 7v4m0 2v1" />
              </svg>
              {i18n.t('problems.title')}
              <span className="output-console__badge">0</span>
            </button>
          </div>
          <div className="output-console__actions">
            <button type="button">
              <ConsoleIcon type="close" />
            </button>
          </div>
        </header>
        <code>
          <i>PS C:\Notes&gt;</i> {'node hello.js Moki'.slice(0, Math.floor(elapsed / 98))}
          {!step && <u />}
          <br />
          {step >= 1 && (
            <>
              <em>Hello, Moki!</em>
              <br />
            </>
          )}
          {step === 2 && (
            <>
              <i>PS C:\Notes&gt; </i>
              <u />
            </>
          )}
        </code>
      </div>
    </div>
  );
}

/** 文件夹改名时保持打开的标签，更新项目树及底部面包屑。 */
function Rename({ step, elapsed, Header }) {
  const name =
    step === 0 ? 'drafts' : 'guides'.slice(0, Math.max(0, Math.floor((elapsed - 2000) / 180)));
  return (
    <div className="wf-rename" inert="">
      <aside>
        <div className="sidebar__toolbar">
          <span className="sidebar__toolbar-label">{label('project')}</span>
        </div>
        <div className="project-tree">
          {['Notes', name, 'intro.md', 'images', 'README.md'].map((file, i) => {
            const folder = [0, 1, 3].includes(i);
            return (
              <div
                key={i}
                className={
                  'project-tree__row moki-ui-row' +
                  (!i ? ' project-tree__row--root' : '') +
                  (i === 1 ? ' project-tree__row--active' : '')
                }
                data-depth={!i ? 0 : i === 2 ? 2 : 1}
              >
                {folder ? (
                  <button type="button" className="project-tree__toggle">
                    <ChevronIcon expanded={i !== 3} />
                  </button>
                ) : (
                  <span className="project-tree__toggle-space" />
                )}
                <span className="project-tree__icon">
                  <FileIcon fileName={file} isFolder={folder} size={18} />
                </span>
                {step === 1 && i === 1 ? (
                  <div className="file-tree__name-field">
                    <input
                      className="moki-rename-input file-tree__item-input file-tree__name-input"
                      value={name}
                      readOnly
                    />
                  </div>
                ) : (
                  <span className="project-tree__name">{file}</span>
                )}
              </div>
            );
          })}
        </div>
      </aside>
      <div className="wf-article">
        <Header name="intro.md" />
        <div className="md-preview">
          <h1>MokiDown</h1>
          <TaskList
            items={[
              { text: label('check'), checked: true },
              { text: label('hit3'), checked: false },
            ]}
          />
        </div>
        <div className="scene-editor-footer">
          Notes <ChevronIcon /> {step === 2 ? name : 'drafts'} <ChevronIcon /> intro.md
        </div>
      </div>
    </div>
  );
}

const samples = {
  run: RunBlock,
  fold: Outline,
  tasks: Tasks,
  html: HtmlBlock,
  git: GitChanges,
  keys: Shortcut,
  diagram: Flow,
  suggest: Suggest,
  find: Find,
  diff: LocalHistory,
  picker: PickerDemo,
  shell: Shell,
  snapshot: SnapshotDemo,
  rename: Rename,
  plugins: PluginDemo,
  ecosystem: PluginDemo,
};
const names = {
  run: 'total.md',
  tasks: 'tasks.md',
  html: 'intro.md',
  diagram: 'flow.md',
  suggest: 'total.ts',
  shell: 'hello.js',
  snapshot: 'total.ts',
};

/** 复用原海报时钟。安装器每幕完成后翻页，官网章节只在进入视口时循环播放。 */
export default function WorkflowDemo({ scene, complete, Header, loop }) {
  const clock = useDemoClock(loop ? 6500 : 0, 100);
  const elapsed = Number.isFinite(clock)
    ? Math.min(clock, 6000)
    : ['shell', 'ecosystem', 'run', 'fold', 'git', 'keys', 'picker', 'rename'].includes(scene.id)
      ? 5500
      : 3500;
  const step = Math.min(2, Math.floor(elapsed / 2000));
  useDemoComplete(clock >= 6000, complete);
  const Sample = samples[scene.id];
  const name =
    scene.id === 'snapshot' && step
      ? null
      : scene.id === 'find' && step === 2
        ? 'editor.md'
        : names[scene.id];
  return (
    <div className={'scene-surface scene-editor-card wf-card wf-card--' + scene.id}>
      {name && <Header name={name} extension={name.split('.').at(-1)} />}
      <div className="wf-body" data-step={step}>
        <Sample Snippet={Snippet} Header={Header} scene={scene} step={step} elapsed={elapsed} />
      </div>
    </div>
  );
}
