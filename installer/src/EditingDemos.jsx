import ChevronIcon from '../../src/components/ui/ChevronIcon';
import { OutlineRow } from '../../src/components/ui/Primitives';
import '../../src/components/layout/sidebar/outline/outline.scss';
import DemoCode from './DemoCode';
import { CheckOutlined, EditOutlined } from '../../src/components/ui/icons';
import { label } from './posterLabels';

/** 以同一组数值生成笔记中的示例和输出，演示不启动运行时。 */
export function RunBlock({ step }) {
  const prices = [12, 8, 5];
  return (
    <div className="md-preview wf-run">
      <h2>{label('sum')}</h2>
      <DemoCode
        step={step}
        source={[
          'const prices = [' + prices.join(', ') + '];',
          'const total = prices.reduce((a, b) => a + b, 0);',
          'console.log(total);',
        ].join('\n')}
        result={prices.reduce((a, b) => a + b, 0)}
      />
    </div>
  );
}

/** 复用 Markdown 任务框的选中态、分支缩进和完成动画。 */
export function TaskList({ items }) {
  return (
    <ul className="contains-task-list">
      {items.map(({ text, checked }) => (
        <li key={text} className="task-list-item" data-task-state={String(checked)}>
          <p>
            <button
              type="button"
              className="md-preview__task-checkbox"
              role="checkbox"
              aria-checked={checked}
            />
            {text}
          </p>
        </li>
      ))}
    </ul>
  );
}

/** 点击大纲定位章节，折叠前一节后再跳转。 */
export function Outline({ step, Header }) {
  return (
    <div className="wf-outline" inert="">
      <aside>
        <div className="sidebar__toolbar">
          <span className="sidebar__toolbar-label">{label('fold.tab')}</span>
        </div>
        <div className="outline">
          {['guide', 'setup', 'publishTitle'].map((key, i) => {
            const Heading = i ? 'h2' : 'h1';
            return (
              <OutlineRow
                key={key}
                className="outline__item outline__item--heading"
                depth={i ? 1 : 0}
              >
                {!i ? (
                  <button type="button" className="outline__toggle">
                    <ChevronIcon expanded />
                  </button>
                ) : (
                  <span />
                )}
                <Heading className="outline__heading">
                  <button type="button" className="outline__jump">
                    <span className="outline__label">
                      <span className={'outline__text' + (i === step ? ' wf-traced' : '')}>
                        {label(key)}
                      </span>
                    </span>
                  </button>
                </Heading>
                <span className="outline__heading-level">H{i ? 2 : 1}</span>
              </OutlineRow>
            );
          })}
        </div>
      </aside>
      <div>
        <Header name="guide.md" />
        <div className="wf-page md-preview">
          <h1>{label('guide')}</h1>
          <h2>
            <ChevronIcon className="wf-fold-arrow" expanded={!step} />
            {label('setup')}
          </h2>
          <div className={'wf-fold' + (step ? ' closed' : '')}>
            <div>
              {label('step1')} <code>intro.md</code>
            </div>
          </div>
          <h2>
            <span className={step === 2 ? 'wf-traced' : ''}>{label('publishTitle')}</span>
          </h2>
          <TaskList
            items={[
              { text: label('step2'), checked: true },
              { text: label('step3'), checked: false },
            ]}
          />
        </div>
      </div>
    </div>
  );
}

/** 勾选后的源码由同一份清单产生，视图切换时沿用工作区标签。 */
export function Tasks({ step }) {
  const items = ['step1', 'step2', 'step3'].map((key, i) => ({
    text: label(key),
    checked: i === 0 || (i === 1 && step > 0),
  }));
  return (
    <div className="wf-tasks" inert="">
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
        <div className="md-preview wf-checklist">
          <h2>{label('publishTitle')}</h2>
          <TaskList items={items} />
        </div>
      )}
    </div>
  );
}

/** 编辑 HTML 标题时保持源码和高亮层同高，确认后显示渲染后的标题。 */
export function HtmlBlock({ step, elapsed }) {
  const title = 'Moki' + 'Down'.slice(0, Math.max(0, Math.floor((elapsed - 2300) / 220)));
  return (
    <div className="wf-html md-preview md-preview--milkdown" inert="">
      <div className="md-preview__html-block ProseMirror-selectednode">
        {step === 1 ? (
          <div className="md-preview__html-panel">
            <div className="md-preview__html-toolbar">
              HTML
              <button type="button" className="md-preview__html-done">
                <CheckOutlined />
              </button>
            </div>
            <div className="md-preview__html-source">
              <div className="md-preview__html-highlight">
                &lt;<b>h1</b> <i>align</i>=<em>"center"</em>&gt;{title}
                <u />
                &lt;/<b>h1</b>&gt;
              </div>
              <textarea
                className="md-preview__html-input"
                rows={1}
                readOnly
                value={'<h1 align="center">' + title + '</h1>'}
              />
            </div>
          </div>
        ) : (
          <>
            <div className="md-preview__html-block-preview">
              <h1>{title}</h1>
            </div>
            {!step && (
              <button type="button" className="md-preview__html-edit">
                <EditOutlined />
              </button>
            )}
          </>
        )}
      </div>
      <h2>{label('guide')}</h2>
      <ol>
        <li>{label('step1')}</li>
        <li>{label('step3')}</li>
      </ol>
    </div>
  );
}
