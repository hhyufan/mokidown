import useDemoClock from './useDemoClock';
import useDemoComplete from './useDemoComplete';
import { RunBlock, Outline, Tasks, HtmlBlock, GitChanges, Shortcut } from './EditingDemos';
import { label } from './posterLabels';
import {
  ArrowRightOutlined,
  CameraOutlined,
  CheckCircleOutlined,
  CheckOutlined,
  CopyOutlined,
  FolderOpenOutlined,
  FolderOutlined,
  PictureOutlined,
  RightOutlined,
  SearchOutlined,
  HistoryOutlined,
  FileTextOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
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
function Snippet({ step }) {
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
          <span className={step === 1 ? 'wf-ghost' : ''}>{'  }'}</span>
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
      <Snippet step={step} />
      {step === 0 ? null : step === 1 ? (
        <div className="wf-hint">
          <b>
            {label('accept')} <kbd>Tab</kbd>
          </b>{' '}
          {label('cancel')} <kbd>Esc</kbd>
        </div>
      ) : (
        <div className="wf-hint">
          <CheckCircleOutlined /> <b>Tab</b>
        </div>
      )}
    </div>
  );
}

/** 展示跨文件检索、命中高亮和键盘定位。 */
function Find({ step, elapsed }) {
  const query = label('query').slice(0, Math.floor(elapsed / 160));

  if (step === 2)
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
          <mark>{label('hit2')}</mark>
          <br />
          <small>22</small>
          <br />
          <small>23</small>
          <i>console.log</i>(<em>'MokiDown'</em>);
        </code>
      </div>
    );
  return (
    <div className="wf-search">
      <div className="wf-query">
        <SearchOutlined /> {query}
        <u />
        <kbd>Ctrl+P</kbd>
      </div>
      <div className="wf-line">
        <span>{label('file')}</span>
        <b>{label('body')}</b>
        <small>{label('hits')}</small>
      </div>
      {query &&
        ['README.md', 'docs/editor.md', 'docs/media.md'].map((path, i) => (
          <div className={'wf-hit ' + (step === i ? 'on' : '')} key={path}>
            <FileIcon extension="md" size={23} />
            <div>
              {path}
              <small>
                {label('row')} {14 + i * 7} ·{' '}
                {label('hit' + (i + 1))
                  .split(query)
                  .map((part, n) => (
                    <span key={n}>
                      {n > 0 && <mark>{query}</mark>}
                      {part}
                    </span>
                  ))}
              </small>
            </div>
            {step === i && <span>↵</span>}
          </div>
        ))}
    </div>
  );
}

/** 并排比较同一份源码快照，逐处定位删除和新增行。 */
function Diff({ step }) {
  const rows = step === 2 ? [1] : [1, 3];
  return (
    <div className="wf-diff">
      {[false, true].map((next) => (
        <div key={String(next)}>
          <div className="wf-line">
            {next ? <FileTextOutlined /> : <HistoryOutlined />}
            {label(next ? 'today' : 'yesterday')}
            <small>
              {next ? '+ ' : '− '}
              {rows.length}
            </small>
          </div>
          <code>
            {[
              'const note = {',
              next ? '  draft: false,' : '  draft: true,',
              '  title: "Moki",',
              next && step < 2 ? '  tags: ["md", "js"]' : '  tags: ["md"]',
              '};',
              '',
              'save(note);',
            ].map((row, i) => (
              <span
                key={i}
                className={
                  rows.includes(i)
                    ? (next ? 'added' : 'removed') +
                      (step === 2 || (step === 0 ? 1 : 3) === i ? ' current' : '')
                    : ''
                }
              >
                <small>{i + 1}</small>
                {row}
              </span>
            ))}
          </code>
        </div>
      ))}
    </div>
  );
}

/** 使用安装器内置的角色素材展示缩略图选择与右侧大图联动。 */
function Picker({ step }) {
  return (
    <div className="wf-picker">
      <div className="wf-line">
        <FolderOpenOutlined /> {label('path')} <RightOutlined /> Moki{' '}
        <small>
          <kbd>Alt+P</kbd>
        </small>
      </div>
      <div className="wf-browser">
        <aside>
          <FolderOutlined /> {label('desktop')}
          <br />
          <span>
            <PictureOutlined /> {label('path')}
          </span>
          <FolderOutlined /> {label('download')}
        </aside>
        <div className="wf-files">
          {[0, 1, 2].map((i) => (
            <div key={i} className={i === step ? 'on' : ''}>
              <i className={'wf-photo photo-' + i} />
              moki-0{i + 1}.png
            </div>
          ))}
        </div>
        <div className="wf-preview">
          <i key={step} className={'wf-photo photo-' + step} />
          <b>moki-0{step + 1}.png</b>
        </div>
      </div>
      <div className="wf-line">
        <span>{label('thumb')}</span>
        <small>moki-0{step + 1}.png</small>
        <b>{label('open')}</b>
      </div>
    </div>
  );
}

/** 运行当前文件，终端展示与代码对应的检查结果。 */
function Shell({ step, elapsed }) {
  return (
    <div className="wf-terminal">
      <code>
        <b>const</b> docs = [<em>'intro.md'</em>, <em>'guide.md'</em>];
        <br />
        docs.<i>forEach</i>(file =&gt; console.<i>log</i>(<em>'✓ '</em> + file));
      </code>
      <div className="wf-line">
        <span>{label('problem')}</span>
        <span>{label('output')}</span>
        <b>{label('terminal')}</b>
        <small>PowerShell ＋</small>
      </div>
      <code>
        <i>PS C:\Notes&gt;</i> {'node check.js'.slice(0, Math.floor(elapsed / 110))}
        {!step && <u />}
        <br />
        {step >= 1 && (
          <>
            <em>✓ intro.md</em>
            <br />
          </>
        )}
        {step === 2 && (
          <>
            <em>✓ guide.md</em>
            <br />
            <i>PS C:\Notes&gt; </i>
            <u />
          </>
        )}
      </code>
    </div>
  );
}

/** 切换导出底色，保持文字和选区大小一致。 */
function Snapshot({ step, elapsed }) {
  if (!step)
    return (
      <div className="wf-suggest wf-selection">
        <Snippet step={2} />
        <div className="wf-hint">
          <CameraOutlined /> <kbd>Ctrl+Alt+S</kbd>
        </div>
      </div>
    );
  return (
    <div className={'wf-snap tone-' + step}>
      <div className="wf-poster">
        <div className="wf-paper">
          <div className="wf-lights">
            ● ● ● <span>total.ts</span>
          </div>
          <Snippet step={2} />
        </div>
      </div>
      <div className="wf-line">
        <CameraOutlined />
        {label('shade')} <i />
        <i />
        <i />
        <small>
          {elapsed < 5100 ? (
            <>
              <CopyOutlined /> {label('copy')}
            </>
          ) : (
            <em>
              <CheckOutlined /> {label('copied')}
            </em>
          )}
        </small>
        <b>{label('save')}</b>
      </div>
    </div>
  );
}

/** 文件夹改名时保持打开的标签，更新项目树及底部面包屑。 */
function Rename({ step, elapsed }) {
  const name =
    step === 0 ? 'drafts' : 'guides'.slice(0, Math.max(0, Math.floor((elapsed - 2000) / 180)));
  return (
    <div className="wf-rename">
      <aside>
        <strong>{label('project')}</strong>
        <div>
          <FolderOpenOutlined /> Notes
        </div>
        <div className="on">
          <FolderOpenOutlined /> <span className={step === 1 ? 'wf-editing' : ''}>{name}</span>
        </div>
        <div>
          <FileIcon extension="md" size={19} /> intro.md
        </div>
        <div>
          <FolderOutlined /> images
        </div>
        <div>
          <FileIcon extension="md" size={19} /> README.md
        </div>
      </aside>
      <div className="wf-article">
        <strong>
          <b>#</b> MokiDown
        </strong>
        <p>☑ {label('check')}</p>
        <p>☐ {label('hit3')}</p>
        <kbd>F2</kbd> <ArrowRightOutlined /> <kbd>Enter</kbd>
        <div className="wf-line">
          Notes <RightOutlined /> <b>{step === 2 ? name : 'drafts'}</b> <RightOutlined /> intro.md
        </div>
      </div>
    </div>
  );
}

/** 展示按语言管理的服务条目，逐项点亮正在检查的服务。 */
function Plugins({ step, elapsed }) {
  const progress = Math.floor((elapsed - 2000) / 20);
  return (
    <div className="wf-plugins">
      <div className="wf-line">
        <b>{label('language')}</b> {label('package')}{' '}
        <small>
          <SearchOutlined /> {label('store')}
        </small>
      </div>
      {[
        ['ts', 'TypeScript', 'typescript-language-server'],
        ['md', 'Markdown', 'Marksman'],
        ['rs', 'Rust', 'rust-analyzer'],
      ].map(([ext, name, service], i) => (
        <div className={'wf-hit ' + (i === 1 ? 'on' : '')} key={name}>
          <FileIcon extension={ext} size={32} />
          <div>
            {name}
            <small>{service}</small>
          </div>
          {i !== 1 ? (
            <small>{label('ready')}</small>
          ) : step === 0 ? (
            <b>＋ {label('install')}</b>
          ) : step === 1 ? (
            <small>
              <progress max={100} value={progress} /> {progress}%
            </small>
          ) : (
            <em>
              <CheckOutlined /> {label('active')}
            </em>
          )}
        </div>
      ))}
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
  diff: Diff,
  picker: Picker,
  shell: Shell,
  snapshot: Snapshot,
  rename: Rename,
  plugins: Plugins,
};
const names = {
  run: 'check.md',
  fold: 'guide.md',
  tasks: 'tasks.md',
  html: 'intro.md',
  git: 'README.md',
  keys: 'MokiDown',
  diagram: 'flow.md',
  suggest: 'total.ts',
  find: 'Notes',
  diff: 'note.js',
  picker: 'Moki',
  shell: 'check.js',
  snapshot: 'total.ts',
  rename: 'intro.md',
  plugins: 'MokiDown',
};

/** 复用原海报时钟。安装器每幕完成后翻页，官网章节只在进入视口时循环播放。 */
export default function WorkflowDemo({ scene, complete, Header, loop }) {
  const clock = useDemoClock(loop ? 6500 : 0, 100);
  const elapsed = Number.isFinite(clock)
    ? Math.min(clock, 6000)
    : ['shell', 'run', 'fold', 'git', 'keys'].includes(scene.id)
      ? 5500
      : 3500;
  const step = Math.min(2, Math.floor(elapsed / 2000));
  useDemoComplete(clock >= 6000, complete);
  const Sample = samples[scene.id];
  const name = scene.id === 'find' && step === 2 ? 'editor.md' : names[scene.id];
  return (
    <div className={'scene-surface scene-editor-card wf-card wf-card--' + scene.id}>
      <Header name={name} extension={name.includes('.') ? name.split('.').at(-1) : 'md'} />
      <div className="wf-body" data-step={step}>
        <Sample step={step} elapsed={elapsed} />
      </div>
    </div>
  );
}
