import {
  CheckOutlined,
  CodeOutlined,
  DownOutlined,
  EditOutlined,
  SearchOutlined,
} from '../../src/components/ui/icons';
import { label } from './posterLabels';

/** 以同一组数值生成笔记中的示例和输出，演示不启动运行时。 */
export function RunBlock({ step }) {
  const prices = [12, 8, 5];
  return (
    <div className="wf-run">
      <strong className="wf-heading">{label('sum')}</strong>
      <div className="wf-block">
        <div className="wf-line">
          javascript{' '}
          <small className={step === 1 ? 'wf-busy' : ''}>
            {step === 1 ? '■ ' : '▷ '}
            {label(step === 1 ? 'running' : 'runIt')}
          </small>
        </div>
        <code>
          <b>const</b> prices = [<em>{prices.join(', ')}</em>];
          <br />
          <b>const</b> total = prices.<i>reduce</i>((a, b) =&gt; a + b, <em>0</em>);
          <br />
          console.<i>log</i>(total);
        </code>
      </div>
      {step > 0 && (
        <div className="wf-result">
          <b>{label('output')}</b>
          {step === 2 ? <em>{prices.reduce((a, b) => a + b, 0)}</em> : label('running')}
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
          <div key={key}>
            <span className={i === step ? 'wf-traced' : ''}>{label(key)}</span>
            <small>{i === 0 ? 'H1' : 'H2'}</small>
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
                {id === 'side'
                  ? keys[elapsed > 3100 ? 1 : 0]
                  : id === 'themeKey'
                    ? 'Ctrl+Shift+/'
                    : 'Ctrl+P'}
              </kbd>
            </small>
          </div>
        ))}
    </div>
  );
}
