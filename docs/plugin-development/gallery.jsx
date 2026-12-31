import { SourceSwitch } from './SourceSwitch';
import { CodeInput } from './browser-fields.jsx';
import { launch } from './sandbox.js';

import { useState, useRef, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { initReactI18next } from 'react-i18next';
import i18n from 'i18next';
import PluginComponent from '../../src/components/ui/PluginComponent';
import { Image } from '../../src/components/ui/Image';
import { Tooltip } from '../../src/components/ui/Popups';
import { EditOutlined, ReloadOutlined } from '../../src/components/ui/icons';
import { createIcon } from '../../src/components/ui/createIcon';
import { codeIcons } from './code-icons.js';
import { jsonLanguage } from '@codemirror/lang-json';
import { javascript } from '@codemirror/lang-javascript';
import { highlightTree, classHighlighter } from '@lezer/highlight';
import { exampleCode, guides, sample, markup } from './component-guides.js';
import { DrawingExample } from './DrawingExample';
import { drawings } from './drawing-guides';
import './gallery.scss';

i18n.use(initReactI18next).init({
  lng: 'zh',
  keySeparator: false,
  initImmediate: false,
  resources: { zh: { translation: __DOC_LABELS__ } },
});

const describe = {
  role: ['user | assistant | system', '消息归属，默认 assistant。'],
  speed: ['number','每个字素的展示间隔，单位为毫秒。默认 36，范围 10 到 500。'],
  maxHeight: ['number', '滚动区最大高度，单位为像素。默认 240，最小 48，最大 1200。'],
  axis: ['x | y | both', '横向、纵向或双向滚动。默认 y。'],
  id: ['string', '操作标识。与 actions 中的键一致，缺省时不发出操作。'],
  value: ['string | number', '当前值。随组件而定，示例值见源码。'],
  text: ['string', '显示的纯文本。'],
  label: ['string', '显示名称或无障碍标签。'],
  title: ['string', '浮层标题或提示文字。'],
  description: ['string', '补充说明或空状态文字。'],
  placeholder: ['string', '未输入时显示的提示。'],
  checked: ['boolean', '初始是否选中，默认 false。'],
  disabled: ['boolean', '禁用交互，默认 false。'],
  danger: ['boolean', '使用危险操作配色，默认 false。'],
  loading: ['boolean', '显示加载状态，默认 false。'],
  variant: ['default | primary | text | link', '按钮外观，默认 default。'],
  size: ['small | medium', '传 small 使用小尺寸，否则沿用宿主默认值。'],
  tone: ['info | success | warning | error', '提示级别，默认 info。'],
  icon: ['string', '宿主图标名，如 SaveOutlined。未知名称会忽略。'],
  vertical: ['boolean', '为 true 时垂直排列，默认水平排列。'],
  wrap: ['boolean', '允许子项自动换行，默认 false。'],
  children: ['PluginUiBlock[]', '嵌套的界面块。TSX 中直接写在标签之间。'],
  min: ['number', '允许的最小值。'],
  max: ['number', '允许的最大值。'],
  step: ['number', '正数步长，默认 1。'],
  src: ['string', '图片地址，可使用相对文档的路径。'],
  color: ['string', '形如 #4091ff 的六位十六进制颜色。'],
  query: ['string', '要查找的文本。'],
  stage: ['string', '当前阶段，例如 downloading、installing。'],
  options: ['Option[]', '每项包含 value，可选 label、disabled。value 是字符串或数字。'],
  nodes: ['UiTreeNode[]', '每个节点需要唯一的 key，可选 title 和 children。'],
};
const numberFields = ['InputNumber', 'Slider', 'TaskRing', 'TaskStatusIndicator'];
const stringFields = [
  'Input',
  'Password',
  'TextArea',
  'JsonCodeEditor',
  'ColorPicker',
  'ColorPickerPanel',
  'NoteMarkColor',
];
/** 根据组件和字段名解释属性类型。 */
function property(name, key) {
  if (key === 'value') {
    if (numberFields.includes(name))
      return [
        'number',
        name.startsWith('Task') ? '进度百分比，范围为 0 至 100。' : '当前数值，使用数字字面量。',
      ];
    if (stringFields.includes(name))
      return ['string', name.includes('Color') ? '当前十六进制颜色。' : '当前文本。'];
    if (name === 'Button') return ['string | number', '点击时回传，可省略。'];
    return ['string | number', '使用与选项相同类型的值。'];
  }
  return describe[key];
}

/** 展示示例并在编辑后重新运行。 */
function Example({ name, live }) {
  const [model, setModel] = useState(() => ({ blocks: [sample(name)] }));
  const [lastAction, setLastAction] = useState(null);
  const [output, setOutput] = useState(null);
  const runtime = useRef(null);
  useEffect(() => {
    if (!live) return;
    const options = {
      source: live.source,
      path: live.path,
      input: 'Moki 📝',
      manifest: JSON.stringify({
        title: guides[name].title,
        permissions: ['ui.customEditors', 'ui.notifications'],
      }),
    };
    const worker = launch(options, (entry) => {
      if (entry.kind === 'view') {
        try {
          let budget = 100;
          /** 限制节点深度和总量，拒绝无效组件树。 */
          function check(block, depth) {
            if (!block || --budget < 0 || depth > 10 || !Object.hasOwn(guides, block.component))
              throw Error('请使用组件目录内的控件，嵌套最多 10 层、总数最多 100。');
            for (const item of block.children ?? []) check(item, depth + 1);
          }
          // 节点与选项都是结构化数据。拒绝循环引用和超大的模型。
          if (JSON.stringify(entry.model).length > 100000) throw Error('示例过大，请减少数据。');
          entry.model.blocks.forEach((node) => check(node, 0));
          setModel({ ...entry.model, viewId: entry.viewId });
          setOutput(null);
        } catch (error) {
          setOutput({ kind: 'error', value: error.message });
        }
      } else if (['notification', 'log', 'error'].includes(entry.kind)) {
        setOutput({ kind: entry.kind, value: String(entry.value).slice(0, 1500) });
      }
    });
    runtime.current = worker;
    return () => worker.stop();
  }, [name, live]);
  /** 回显组件触发的交互事件。 */
  function action(message, component) {
    const { actionId, value } = message;
    const controlled = [
      'SegmentedSwitch',
      'StepSlider',
      'ColoredOptionDropdown',
      'ColorPicker',
      'ColorPickerPanel',
      'NoteMarkColor',
    ];
    setModel((current) => ({
      ...current,
      blocks: current.blocks.map((block) =>
        block.id === actionId && controlled.includes(block.component)
          ? { ...block, props: { ...block.props, value } }
          : block,
      ),
    }));
    setLastAction(component === 'Password' ? { ...message, value: '••••' } : message);
    setOutput(null);
    if (live) {
      runtime.current?.send({ type: 'action', id: actionId, value, viewId: model.viewId });
    }
  }
  /** 将示例节点交给共享插件组件渲染。 */
  function render(node, index) {
    return (
      <PluginComponent
        key={index}
        block={node}
        onAction={(message) => action(message, node.component)}
        renderImage={(src, alt) =>
          ['./app-icon.png', './brand.webp'].includes(src) ? (
            <Image src={src} alt={alt} width={src === './app-icon.png' ? 76 : 148} />
          ) : (
            <span>网页示例仅加载内置图片</span>
          )
        }
      >
        {node.children?.map(render)}
      </PluginComponent>
    );
  }
  return (
    <>
      <div className="component-canvas" data-name={name}>
        {(!live || model.viewId) && model.blocks.map(render)}
      </div>
      {(model.viewId || guides[name].event || guides[name].children?.some((child) => child.id)) && (
        <div className="component-log" role="status">
          <span>uiAction</span>
          {lastAction ? (
            <Code code={JSON.stringify(lastAction)} json />
          ) : (
            <code>
              {live && !model.viewId
                ? output?.kind === 'error'
                  ? '运行失败'
                  : '正在运行…'
                : '操作上方组件，查看回传数据'}
            </code>
          )}
        </div>
      )}
      {output &&
        !(
          output.kind === 'notification' &&
          lastAction &&
          output.value === String(lastAction.value)
        ) && (
          <div className="component-log component-output" role="status">
            <span>
              {output.kind === 'error' ? '错误' : output.kind === 'log' ? '日志' : '通知'}
            </span>
            <code>{output.value}</code>
          </div>
        )}
    </>
  );
}

const parser = javascript({ typescript: true, jsx: true }).language.parser;
/** 显示带语法配色的示例源码。 */
function Code({ code, json = false }) {
  const result = [];
  let last = 0;
  highlightTree(
    (json ? jsonLanguage.parser : parser).parse(code),
    classHighlighter,
    (from, to, className) => {
      result.push(
        code.slice(last, from),
        <span key={from} className={className}>
          {code.slice(from, to)}
        </span>,
      );
      last = to;
    },
  );
  return (
    <code className="example-syntax" id={json ? undefined : 'sample-code'}>
      {result}
      {code.slice(last)}
    </code>
  );
}

const RunIcon = createIcon(
  'run',
  ['M6 4a1 1 0 0 1 1.5-.86l13 8a1 1 0 0 1 0 1.72l-13 8A1 1 0 0 1 6 20Z'],
  '0 0 24 24',
);

/** 按示例操作选择工具栏图标。 */
function CodeIcon({ name }) {
  return (
    <svg
      aria-hidden="true"
      className={'glyph glyph-' + name}
      viewBox="0 0 24 24"
      strokeLinecap="round"
      strokeLinejoin="round"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
    >
      <path d={codeIcons[name]} />
    </svg>
  );
}

/** 为示例按钮提供图标和悬停说明。 */
function ExampleAction({ label, icon: Icon, onClick }) {
  return (
    <Tooltip title={label} trigger={['hover', 'focus']} destroyOnHidden>
      <button type="button" className="icon-button" aria-label={label} onClick={onClick}>
        {typeof Icon === 'string' ? <CodeIcon name={Icon} /> : <Icon aria-hidden="true" />}
      </button>
    </Tooltip>
  );
}

/** 将组件说明、示例和源码操作组合为参考页。 */
function Reference({ name }) {
  const [architecture, setArchitecture] = useState(document.documentElement.dataset.source || 'di');
  const { current: drafts } = useRef({});
  const { title, description, fields, event } = guides[name];
  const [copied, setCopied] = useState(false);
  const node = sample(name);
  const source = markup(node);
  const hasAction = event || node.children?.some((child) => child.id);
  const keys = event ? ['id', ...fields] : fields;
  const items = Object.keys(guides);
  const index = items.indexOf(name);
  const typed = architecture === 'di';
  const path = typed ? 'src/index.tsx' : 'src/index.jsx';
  const code = exampleCode(name, architecture);
  const draft = useRef(drafts[architecture] ?? code);
  const [editing, edit] = useState(drafts[architecture] !== undefined);
  const [live, setLive] = useState(null);
  const [runId, bump] = useState(0);
  /** 仅切换当前示例，保留两份编辑草稿并在卸载旧预览时释放沙箱。 */
  function switchSource(next) {
    draft.current = drafts[next] ?? exampleCode(name, next);
    edit(drafts[next] !== undefined);
    setLive(null);
    setCopied(false);
    setArchitecture(next);
  }
  /** 用当前草稿重新挂载示例。 */
  function run() {
    setLive({ source: draft.current, path });
    bump((n) => n + 1);
  }
  /** 将编辑区恢复为初始示例。 */
  function restore() {
    delete drafts[architecture];
    draft.current = code;
    setLive(null);
    bump((n) => n + 1);
    edit(false);
  }
  /** 将完整示例写入剪贴板。 */
  async function copy() {
    try {
      await navigator.clipboard.writeText(draft.current);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      if (editing) {
        document.querySelector('.tsx-sample .cm-content')?.focus();
        document.execCommand('selectAll');
        return;
      }
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('#sample-code'));
      getSelection().removeAllRanges();
      getSelection().addRange(range);
    }
  }
  return (
    <article className="component-guide">
      <h1>
        {title} <code>{name}</code>
      </h1>
      <p>{description}</p>
      <h2 id="demo">交互示例</h2>
      <div className="component-example">
        <Example name={name} live={live} key={architecture + runId} />
        <div className="demo-toolbar" role="group" aria-label="示例操作">
          <code>{path}</code>
          <SourceSwitch value={architecture} onSelect={switchSource} />
          <ExampleAction
            label={editing ? '运行' : '编辑示例'}
            onClick={editing ? run : () => edit(true)}
            icon={editing ? RunIcon : EditOutlined}
          />
          <ExampleAction label="重置" onClick={restore} icon={ReloadOutlined} />
          <ExampleAction
            label={copied ? '已复制' : '复制完整示例'}
            onClick={copy}
            icon={copied ? 'check' : 'copy'}
          />
        </div>
        {editing ? (
          <CodeInput key={architecture} value={draft.current} tsx={typed} jsx={!typed} onChange={(value) => {
            draft.current = drafts[architecture] = value;
          }} onRun={run} />
        ) : (
          <pre>
            <Code code={code} />
          </pre>
        )}
      </div>
      {editing && (
        <p>
          按 <kbd>Ctrl / ⌘ + Enter</kbd>{' '}
          运行。示例在浏览器内存中执行，仅模拟视图与通知。修改示例后可点“重置”恢复。
        </p>
      )}
      {['Image', 'PreviewGroup'].includes(name) && (
        <p>
          网页预览支持打开和切换内置图片。桌面端可使用图片编辑与保存功能。复制到本地后，请换成文档旁的图片路径。
        </p>
      )}
      <p>
        将示例保存到 <code>{path}</code>，把清单的 <code>entry</code> 改为该路径。{typed ? "控制器通过 features() 挂载视图，tsconfig.json 需开启 experimentalDecorators。" : "入口使用 plugin() 组合视图。"}给清单添加 <code>ui.customEditors</code>
        {hasAction && (
          <>
            {' '}
            和 <code>ui.notifications</code>
          </>
        )}{' '}
        权限，在编辑器中打开 <code>.mnote</code> 文件。
        <a className="text-link" href="./index.html#connect">
          本地调试 →
        </a>
      </p>
      <h2 id="props">属性</h2>
      {keys.length ? (
        <table>
          <thead>
            <tr>
              <th>属性</th>
              <th>类型</th>
              <th>行为</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((key) => {
              const [type, desc] = property(name, key);
              return (
                <tr key={key}>
                  <td>{key}</td>
                  <td>
                    <code>{type}</code>
                  </td>
                  <td>{desc}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : (
        <p>
          该组件不接收插件传入的属性，直接使用 <code>{source}</code>。
        </p>
      )}
      <h2 id="events">操作回调</h2>
      <p>
        {event ||
          (node.children
            ? '容器本身不发送操作。子控件通过自己的 id 绑定 actions，回调接收对应的 value。'
            : '展示型组件，不发送 uiAction。')}
      </p>
      {event && (
        <p>
          此例使用 <code>id="demo"</code>。宿主会将操作交给 <code>actions.demo</code>
          ，第二个参数包含 <code>documentId</code>、<code>actionId</code> 和 <code>value</code>
          。需要持久化时由插件保存状态，再调用 <code>api.customEditors.refreshView</code> 刷新视图。
        </p>
      )}
      <div className="component-pager">
        {[items[index - 1], items[index + 1]].map((id, i) =>
          id ? (
            <a key={id} href={'./component-' + id + '.html'}>
              {i ? '下一项 · ' : '← '}
              {guides[id].title}
              {i ? ' →' : ''}
            </a>
          ) : (
            <span key={i} />
          ),
        )}
      </div>
    </article>
  );
}

const entry = document.getElementById('catalog-entry');
const drawing = drawings[entry.dataset.name];
const root = createRoot(entry);
root.render(
  drawing ? <DrawingExample guide={drawing} Code={Code} ExampleAction={ExampleAction} /> :
    <Reference name={entry.dataset.name} />,
);
