import {
  CheckOutlined,
  CodeOutlined,
  DownOutlined,
  EditOutlined,
  BranchesOutlined,
  SearchOutlined,
  FileTextOutlined,
} from '../../src/components/ui/icons';
import FileIcon from '../../src/components/ui/MaterialFileTypeIcon';
import { label } from './posterLabels';

/** 以一段固定脚本的逐行输出展示笔记里的执行过程。 */
export function RunBlock({ step, elapsed }) {
  const files = ['intro.md', 'setup.md', 'api.md'];
  const count = Math.max(0, Math.min(files.length, Math.floor((elapsed - 1800) / 600)));
  return (
    <div className="wf-run">
      <strong className="wf-heading">{label('links')}</strong>
      <div className="wf-block">
        <div className="wf-line">
          JavaScript{' '}
          <small className={step === 1 ? 'wf-busy' : ''}>
            {step === 1 ? '■ ' : '▷ '}
            {label(step === 1 ? 'running' : 'runIt')}
          </small>
        </div>
        <code>
          <b>for</b> (<b>const</b> page <b>of</b> [<em>'intro'</em>, <em>'setup'</em>,{' '}
          <em>'api'</em>]) {'{'}
          <br />
          {'  '}console.<i>log</i>(<em>'✓ '</em> + page + <em>'.md'</em>);
          <br />
          {'}'}
        </code>
      </div>
      {step > 0 && (
        <div className="wf-result">
          <b>{label('output')}</b>
          {files.slice(0, count).map((file) => (
            <em key={file}>
              <CheckOutlined /> {file}
            </em>
          ))}
        </div>
      )}
    </div>
  );
}

/** 收起章节后再通过大纲定位，标题的提示线保持与文字等宽。 */
export function Outline({ step }) {
  return (
    <div className="wf-outline">
      <aside>
        <strong>{label('fold.tab')}</strong>
        {['guide', 'setup', 'publishTitle'].map((key, i) => (
          <div key={key} className={i === step ? 'on' : ''}>
            {i === 0 ? 'H1' : 'H2'} {label(key)}
          </div>
        ))}
      </aside>
      <div className="wf-page">
        <strong className="wf-heading">{label('guide')}</strong>
        <div className="wf-sub">
          <DownOutlined className={step ? 'wf-collapsed' : ''} /> {label('setup')}
          {step > 0 && <small> ···</small>}
        </div>
        <div className={'wf-fold' + (step ? ' closed' : '')}>
          <div>
            <div>{label('step1')}</div>
            <code>notes/intro.md</code>
          </div>
        </div>
        <div className="wf-sub">
          <DownOutlined />{' '}
          <span className={step === 2 ? 'wf-traced' : ''}>{label('publishTitle')}</span>
        </div>
        <div>☑ {label('step2')}</div>
        <div>☐ {label('step3')}</div>
      </div>
    </div>
  );
}

/** 前两步改变勾选状态，第三步以同一份数据绘制 Markdown 源码。 */
export function Tasks({ step }) {
  const items = ['step1', 'step2', 'step3'].map((id, i) => ({
    text: label(id),
    checked: i === 0 || (i === 1 && step > 0),
  }));
  return (
    <div className="wf-tasks">
      <div className="wf-line">
        <span className={step < 2 ? 'on' : ''}>{label('markup')}</span>
        <span className={step === 2 ? 'on' : ''}>
          <CodeOutlined /> {label('code')}
        </span>
        <small>{items.filter((item) => item.checked).length} / 3</small>
      </div>
      {step === 2 ? (
        <code>
          {'## ' + label('publishTitle') + '\n\n'}
          {items.map((item) => (
            <span key={item.text}>
              - [<em>{item.checked ? 'x' : ' '}</em>] {item.text}
              {'\n'}
            </span>
          ))}
        </code>
      ) : (
        <div className="wf-checklist">
          <strong className="wf-heading">{label('publishTitle')}</strong>
          {items.map(({ text, checked }) => (
            <div key={text}>
              <span className={checked ? 'wf-ticked' : ''}>{checked && <CheckOutlined />}</span>
              {text}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** 展示同一个居中标题在渲染和块级源码编辑之间切换的过程。 */
export function HtmlBlock({ step, elapsed }) {
  const title =
    elapsed < 2300 ? 'Moki' : 'Moki' + 'Down'.slice(0, Math.floor((elapsed - 2300) / 220));
  return (
    <div className="wf-html">
      {step === 1 ? (
        <div className="wf-block">
          <div className="wf-line">
            HTML{' '}
            <small>
              <CheckOutlined />
            </small>
          </div>
          <code>
            &lt;<b>h1</b> align=<em>"center"</em>&gt;{title}
            <u />
            &lt;/<b>h1</b>&gt;
          </code>
        </div>
      ) : (
        <div className="wf-center-title">
          {title}
          <EditOutlined />
        </div>
      )}
      <div className="wf-sub">{label('guide')}</div>
      <div className="wf-chapter">
        <span>01</span> {label('step1')}
      </div>
      <div className="wf-chapter">
        <span>02</span> {label('step3')}
      </div>
    </div>
  );
}

/** 从工作区选择一个文件，暂存后继续保留另一处未暂存修改。 */
export function GitChanges({ step }) {
  const staged = step === 2;
  const row = (
    <div className="wf-file on">
      <FileIcon extension="md" size={21} /> README.md <em>{step === 1 ? '+' : 'M'}</em>
    </div>
  );
  return (
    <div className="wf-git">
      <aside>
        <strong>
          <BranchesOutlined /> main
        </strong>
        <div className="wf-sub">
          <DownOutlined /> {label('staged')} · {staged ? 1 : 0}
        </div>
        {staged && row}
        <div className="wf-sub">
          <DownOutlined /> {label('changes')} · {staged ? 1 : 2}
        </div>
        {!staged && row}
        <div className="wf-file">
          <FileIcon extension="ts" size={21} /> api.ts <em>M</em>
        </div>
      </aside>
      <div>
        <div className="wf-line">
          <FileTextOutlined /> README.md{' '}
          <small>
            {staged ? <CheckOutlined /> : '＋'} {label(staged ? 'staged' : 'stageIt')}
          </small>
        </div>
        <code>
          # MokiDown
          <br />
          <br />
          <span>− [ ] {label('links')}</span>
          <em>+ [x] {label('links')}</em>
          <br /> [ ] {label('step3')}
        </code>
      </div>
    </div>
  );
}

/** 搜索命令后捕获新的组合键，示例只更新画面。 */
export function Shortcut({ step, elapsed }) {
  const query = label('toggle').slice(0, Math.max(0, Math.floor((elapsed - 400) / 170)));
  const keys = ['Ctrl+B', 'Ctrl+Shift+B'];
  return (
    <div className="wf-keys">
      <strong className="wf-heading">{label('shortcuts')}</strong>
      <div className="wf-query">
        <SearchOutlined /> {query || <small>{label('command')}</small>}
        {step === 0 && <u />}
      </div>
      {['side', 'themeKey', 'find.tab']
        .filter((id) => label(id).toLowerCase().includes(query.toLowerCase()))
        .map((id, i) => (
          <div className="wf-line" key={id}>
            {label(id)}
            <small>
              {i === 0 && step === 2 && (
                <em>
                  <CheckOutlined /> {label('done')}{' '}
                </em>
              )}
              <kbd className={i === 0 && step === 1 ? 'wf-editing' : ''}>
                {i === 0 ? keys[elapsed > 3100 ? 1 : 0] : i === 1 ? 'Ctrl+Shift+/' : 'Ctrl+P'}
              </kbd>
            </small>
          </div>
        ))}
    </div>
  );
}
