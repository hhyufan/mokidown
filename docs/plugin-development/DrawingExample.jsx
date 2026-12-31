import { SourceSwitch } from './SourceSwitch';
import { drawingSource } from './drawing-guides';
import { useState } from 'react';
import PluginUiBlocks from '../../src/components/editor/PluginUiBlocks';
import { PluginStrip, FileTrailing } from '../../src/components/ui/PluginStrip';
import { Input, Segmented } from '../../src/components/ui';
import { syntaxForeground } from '../../src/utils/syntaxPalette';
import { fileTrailing, validateSlot } from '../../src/services/pluginSlots';
import { ui } from '../../plugins/sdk/index.mjs';

const positions = [
  ['explorer.top', '文件列表'],
  ['editor.top', '编辑区上方'],
  ['editor.bottom', '编辑区下方'],
  ['status.left', '状态栏左侧'],
  ['status.right', '状态栏右侧'],
].map(([value, label]) => ({ value, label }));

/** 用和工作台一致的校验、紧凑控件和命令参数展示五处插槽。 */
function SlotPreview({ position, select, onAction }) {
  const slot = validateSlot({
    id: 'notes.tools',
    position,
    items: [
      ui.component('Tag', { text: '草稿' }),
      ui.component('Button', { label: '复查', id: 'notes.check' }),
    ],
  });
  const strip = (
    <div className="plugin-strip" data-position={position}>
      <PluginStrip
        items={slot.items}
        onAction={(action) => onAction({ ...action, slotId: slot.id })}
      />
    </div>
  );
  return (
    <>
      <div className="drawing-choices">
        <Segmented options={positions} value={position} onChange={select} />
      </div>
      <div className="drawing-workspace">
        <div>
          {position === 'explorer.top' && strip}
          <p>周报.mnote</p>
          <p>目录.mnote</p>
        </div>
        <div>
          {position === 'editor.top' && strip}
          <p>复查文档中的链接</p>
          {position === 'editor.bottom' && strip}
        </div>
        <div>
          {position === 'status.left' && strip}
          <span>周报.mnote</span>
          {position === 'status.right' && strip}
        </div>
      </div>
    </>
  );
}

/** 本地过滤示例只处理内置记录，不读取网站访问者的文件。 */
function FilePreview() {
  const [query, setQuery] = useState('');
  const files = ['周报.mnote', '周计划.mnote', '资料.mnote'].filter((name) => name.includes(query));
  return (
    <div className="drawing-files">
      <Input
        placeholder="输入文件名筛选"
        aria-label="筛选示例文件"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {files.map((name) => (
        <div key={name}>
          {name}
          <FileTrailing
            file={{
              pluginTrailing: fileTrailing([
                ui.component('Tag', { text: '草稿' }),
                ui.component('TaskRing', { value: 65 }),
              ]),
            }}
          />
        </div>
      ))}
      {!files.length && <p>没有匹配的文件</p>}
    </div>
  );
}

/** 直接读取编辑器语法色表，对照两种主题下相同的标记。 */
function SyntaxPreview() {
  return (
    <div className="drawing-pair">
      {[false, true].map((dark) => (
        <div key={String(dark)} data-dark={dark}>
          <small>{dark ? '深色' : '浅色'}</small>
          <code>
            <strong style={{ color: '#' + syntaxForeground('violet', dark) }}>@title</strong>{' '}
            <span style={{ color: '#' + syntaxForeground('teal', dark) }}>周报</span>
          </code>
        </div>
      ))}
    </div>
  );
}

/** 预览直接挂载编辑器的原生渲染器，交互只修改本页内存中的模型。 */
export function DrawingExample({ guide, Code, ExampleAction }) {
  const { title, name, description, model, note } = guide;
  const [message, setMessage] = useState(null);
  const [position, select] = useState('editor.bottom');
  const [blur, setBlur] = useState(false);
  const [copied, setCopied] = useState(false);
  const [blocks, setBlocks] = useState(model?.blocks);
  const [architecture, setArchitecture] = useState(document.documentElement.dataset.source || 'di');
  const code = drawingSource(guide, architecture, position);
  const path = architecture === 'js' ? 'src/index.js' : 'src/index.ts';
  /** 回写受控字段并保留原始事件，以便核对真实的交互协议。 */
  function action(event) {
    setMessage(event);
    const { actionId, value, itemId } = event;
    setBlocks((current) =>
      current?.map((block) => {
        if (itemId)
          return {
            ...block,
            items: block.items.map((item) => {
              if (item.id !== itemId) return item;
              if (actionId === 'rate') return { ...item, rating: value };
              if (actionId === 'renameCover') return { ...item, caption: value };
              if (actionId === 'addTag')
                return { ...item, tags: [...new Set([...item.tags, value])] };
              if (actionId === 'removeTag')
                return { ...item, tags: item.tags.filter((tag) => tag !== value) };
              return item;
            }),
          };
        if (block.id !== actionId) return block;
        return block.type === 'filterBar' ? { ...block, selected: value } : { ...block, value };
      }),
    );
  }
  /** 复制当前页示例，浏览器拒绝剪贴板时选中可手工复制的源码。 */
  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      getSelection()?.selectAllChildren(document.querySelector('#sample-code'));
    }
  }
  const preview =
    name === 'ui.mask' && blur
      ? [
          {
            ...blocks[0],
            items: [{ id: 'item', caption: '模糊取色', ...ui.mask('已过滤', './brand.webp') }],
          },
        ]
      : blocks;
  return (
    <article className="component-guide">
      <h1>
        {title} <code>{name}</code>
      </h1>
      <p>{description}</p>
      <h2 id="demo">渲染预览</h2>
      <div className="component-example">
        {name === 'ui.mask' && (
          <div className="drawing-choices">
            <Segmented
              options={['不加载图片', '模糊取色']}
              value={blur ? '模糊取色' : '不加载图片'}
              onChange={(v) => setBlur(v === '模糊取色')}
            />
          </div>
        )}
        {name === 'slots' ? (
          <SlotPreview position={position} select={select} onAction={action} />
        ) : name === 'trailing' ? (
          <FilePreview />
        ) : name === 'ui.highlight' ? (
          <SyntaxPreview />
        ) : (
          <div className="drawing-preview">
            <PluginUiBlocks viewModel={{ ...model, blocks: preview }} onAction={action} />
          </div>
        )}
        {message && (
          <div className="component-log" role="status">
            <span>uiAction</span>
            <Code json code={JSON.stringify(message)} />
          </div>
        )}
      </div>
      <h2 id="props">接入代码</h2>
      <p>
        把下面的文件设为清单的 <code>entry</code>。
        {model ? '声明 mnote 扩展名和 ui.customEditors 权限，打开 .mnote 文件查看绘制效果。' : '启用插件后，宿主会调用 setup 完成注册。'}
      </p>
      <div className="component-example">
        <div className="demo-toolbar">
          <code>{path}</code>
          <SourceSwitch value={architecture} onSelect={(next) => {
            setCopied(false);
            setArchitecture(next);
          }} />
          <ExampleAction
            label={copied ? '已复制' : '复制代码'}
            icon={copied ? 'check' : 'copy'}
            onClick={copy}
          />
        </div>
        <pre>
          <Code code={code} />
        </pre>
      </div>
      <h2 id="events">使用说明</h2>
      <p>{note}</p>
      <p>
        <a href="./file-view.html">从扩展名接入预览</a> · <a href="./locations.html">工作台插槽</a>{' '}
        · <a href="./drawing.html">薄涂、蒙版与高亮</a>
      </p>
    </article>
  );
}
