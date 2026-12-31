/** @file 将插件传来的声明式数据转换成宿主组件，并按协议回传交互结果。 */

import { Suspense, useLayoutEffect, useRef, useState } from 'react';
import { componentIcons, getComponent } from './registry';
import { Button } from './Controls';

/**
 * 只保留字符串，避免把插件对象隐式转换成标签内容。
 * @param {unknown} value 来自插件的字段。
 * @returns {string|undefined} 有效文本，允许空字符串。
 */
const str = (value) => (typeof value === 'string' ? value : undefined);
/**
 * 筛选可作为选项值或节点键的标量。
 * @param {unknown} value 来自插件的字段。
 * @returns {string|number|undefined} 字符串或有限数字。
 */
const scalar = (value) => (Number.isFinite(value) ? value : str(value));
/**
 * 只接受数组，缺失或无效的集合按空列表处理。
 * @param {unknown} items 插件提供的集合。
 */
const list = (items) => (Array.isArray(items) ? items : []);
/**
 * 按原顺序提取选项，丢弃缺少有效值的条目和未支持的字段。
 * @param {unknown} items 插件提供的 options。
 * @returns {Array<{value:string|number,label:string,disabled:boolean}>} 可传给选择控件的选项。
 */
const safeOptions = (items) =>
  list(items).flatMap((item) => {
    const value = scalar(item?.value);
    return value === undefined
      ? []
      : [{ value, label: str(item.label) ?? String(value), disabled: !!item.disabled }];
  });

/**
 * 从树节点中仅提取键、纯文本标题和子节点，跳过无效键所在的子树。
 * @param {unknown} nodes 插件传来的树节点列表。
 * @param {number} [depth=0] 根节点深度为 0，深度超过 32 后停止递归。
 * @returns {Array} 可交给 Tree 的节点。
 */
function treeData(nodes, depth = 0) {
  if (depth > 32) return [];
  return list(nodes).flatMap((node) => {
    const key = scalar(node?.key);
    return key === undefined
      ? []
      : [
          {
            key,
            title: str(node.title) ?? String(key),
            children: treeData(node.children, depth + 1),
          },
        ];
  });
}

const MAX_PENDING_INPUTS = 32;
const MAX_PENDING_UNITS = 1024 * 1024;

/** 仅记录已上报的文本。插件可能不回写，按条数和 UTF-16 总长度限制每个控件保留的历史。 */
function rememberInput(queue, value) {
  queue.push(value);
  let units = 0;
  for (let i = queue.length - 1; i >= 0; i--) {
    units += queue[i].length;
    if (queue.length - i > MAX_PENDING_INPUTS || units > MAX_PENDING_UNITS) {
      queue.splice(0, i + 1);
      break;
    }
  }
}

/**
 * 插件通过消息异步回写视图，用户操作先更新本地草稿。只在外部值变化时同步，
 * 避免其他控件更新覆盖未回写的输入。控件身份与值分离，保留选区、焦点和拖动手势。
 * @param {Object} props 宿主筛选后的控件属性。
 * @param {import('react').ElementType} props.control 实际输入控件。
 * @param {string|number|boolean|null} [props.value] 插件视图模型中的当前值。
 * @param {Function} [props.emit] 上报用户操作，外部重置不触发。
 * @param {boolean} [props.textInput] 文本输入框按顺序确认原样回写的值。
 * @param {Function} [props.read] 从事件中提取值，省略时使用变更回调的首个参数。
 * @param {boolean} [props.toggle] 开关和复选框使用 checked 接收状态。
 */
function PluginField({ control: Control, value, emit, read, toggle, textInput, ...props }) {
  const [draft, setDraft] = useState(value);
  const pending = useRef([]);
  useLayoutEffect(() => {
    // 插件可以合并更新。遇到相同值时只确认最早一次，避免输入法反复修改时提前丢掉后续记录。
    const queue = pending.current;
    const index = queue.indexOf(value);
    if (index >= 0) {
      queue.splice(0, index + 1);
      return;
    }
    // 插件主动改写或移除 value，放弃旧草稿及其待确认记录。
    queue.length = 0;
    setDraft(value);
  }, [value]);
  /** 向宿主发送带操作标识和值的消息。 */
  const change = (input) => {
    const next = read ? read(input) : input;
    if (textInput && emit) rememberInput(pending.current, next);
    setDraft(next);
    emit?.(next);
  };
  const state = toggle ? { checked: draft } : { value: textInput ? (draft ?? '') : draft };
  return <Control {...props} {...state} onChange={change} />;
}

/**
 * 渲染一个已注册且有对应属性映射的组件，未知组件返回 null。
 * 插件消息只提供数据。须逐项筛选属性，禁止直接展开到宿主元素，
 * 也不接受组件路径、事件函数、浮层挂载目标、原始 HTML 或自定义 CSS。
 * @param {Object} props 由宿主提供的渲染上下文。
 * @param {Object} props.block 声明式组件描述。
 * @param {string} props.block.component 注册表内的组件名。
 * @param {Object} [props.block.props] 未经信任的插件数据，按组件类型决定可用字段。
 * @param {string} [props.block.id] 发送 uiAction 时使用的 actionId，缺失或为空时不发送。
 * @param {Function} [props.onAction] 接收包含 type、actionId 和 value 的操作消息。
 * @param {import('react').ReactNode} [props.children] 由宿主递归渲染的内容，供容器或浮层使用。
 * @param {Function} props.renderImage 图片渲染入口，接收筛选后的地址和标签，由宿主处理图片来源。
 */
export default function PluginComponent({ block, onAction, children, renderImage, drawer }) {
  const [visible, setVisible] = useState(false);
  const { component: name, props: input, id } = block;
  const p = input || {};
  const Component = getComponent(name);
  if (!Component) return null;
  const label = str(p.label);
  const text = str(p.text) ?? label;
  const common = {
    'aria-label': label,
    disabled: !!p.disabled,
    size: p.size === 'small' ? 'small' : undefined,
  };
  const actionable = typeof id === 'string' && id && typeof onAction === 'function';
  /**
   * 仅对声明了操作标识的组件回传结果。
   * @param {unknown} value 当前组件生成的操作值，例如勾选状态、选项值或文本。
   */
  const emit = (value) => {
    if (actionable) onAction({ type: 'uiAction', actionId: id, value });
  };
  const Icon =
    typeof p.icon === 'string' && Object.hasOwn(componentIcons, p.icon)
      ? componentIcons[p.icon]
      : null;
  const value = scalar(p.value);
  const options = safeOptions(p.options);
  const field = { control: Component, emit: actionable ? emit : undefined };
  const trigger = <Button {...common}>{label || str(p.title)}</Button>;

  switch (name) {
    case 'EditorDrawer':
      return (
        <Component title={str(p.title) || label} open={drawer?.open} onToggle={drawer?.onToggle}>
          {children}
        </Component>
      );
    case 'MessageList':
      return (
        <Component
          label={label}
          maxHeight={
            Number.isFinite(p.maxHeight) ? Math.max(48, Math.min(1200, p.maxHeight)) : undefined
          }
        >
          {children}
        </Component>
      );
    case 'MessageBubble':
      return (
        <Component
          label={label}
          role={['user', 'system'].includes(p.role) ? p.role : 'assistant'}
          text={str(p.text)}
        >
          {children}
        </Component>
      );
    case 'Typewriter':
      return (
        <Component
          text={text}
          speed={Number.isFinite(p.speed) ? Math.max(10, Math.min(500, p.speed)) : undefined}
        />
      );
    case 'DiffBlock':
      return <Component title={str(p.title)} text={text} />;
    case 'MessageComposer':
      return (
        <Component
          label={label}
          placeholder={str(p.placeholder)}
          disabled={!!p.disabled}
          loading={!!p.loading}
          emit={actionable ? emit : undefined}
        />
      );
    case 'Button':
      return (
        <Component
          {...common}
          danger={!!p.danger}
          loading={!!p.loading}
          type={['primary', 'link', 'text'].includes(p.variant) ? p.variant : 'default'}
          icon={Icon && <Icon />}
          onClick={() => emit(value)}
        >
          {text}
        </Component>
      );
    case 'Input':
    case 'Password':
    case 'TextArea':
      return (
        <PluginField
          key={name}
          {...field}
          {...common}
          textInput
          value={value}
          placeholder={str(p.placeholder)}
          read={(event) => event.target.value}
        />
      );
    case 'Select':
    case 'AutoComplete':
    case 'Segmented':
      return (
        <PluginField
          key={name}
          {...field}
          {...common}
          value={
            value ?? (name === 'Segmented' ? options.find((item) => !item.disabled)?.value : null)
          }
          options={options}
        />
      );
    case 'SegmentedSwitch':
    case 'StepSlider':
    case 'ColoredOptionDropdown':
      return <Component label={label} value={value} options={options} onChange={emit} />;
    case 'Switch':
    case 'Checkbox':
      return (
        <PluginField
          key={name}
          {...field}
          {...common}
          toggle
          value={!!p.checked}
          read={name === 'Checkbox' ? (event) => event.target.checked : undefined}
        >
          {name === 'Checkbox' && text}
        </PluginField>
      );
    case 'Slider':
    case 'InputNumber': {
      const min = Number.isFinite(p.min) ? p.min : undefined;
      const empty = name === 'Slider' ? (min ?? 0) : null;
      return (
        <PluginField
          key={name}
          {...field}
          aria-label={label}
          disabled={!!p.disabled}
          value={Number.isFinite(value) ? value : empty}
          min={min}
          max={Number.isFinite(p.max) ? p.max : undefined}
          step={Number.isFinite(p.step) && p.step > 0 ? p.step : 1}
        />
      );
    }
    case 'ColorPicker':
    case 'ColorPickerPanel':
    case 'NoteMarkColor':
      return <Component value={str(value)} label={label} onChange={emit} />;
    case 'Alert':
      return (
        <Component
          type={['error', 'success', 'warning'].includes(p.tone) ? p.tone : 'info'}
          showIcon
          message={text}
          description={str(p.description)}
        />
      );
    case 'Empty':
      return <Component description={str(p.description) ?? text} />;
    case 'ScrollArea':
      return (
        <Component label={label} maxHeight={p.maxHeight} axis={p.axis}>
          {children}
        </Component>
      );
    case 'DyeText':
      return <Component text={text} color={str(p.color)} />;
    case 'Space':
      return (
        <Component direction={p.vertical ? 'vertical' : 'horizontal'} wrap={!!p.wrap}>
          {children}
        </Component>
      );
    case 'Compact':
      return <Component size={common.size}>{children}</Component>;
    case 'Text':
    case 'Paragraph':
    case 'Tag':
      return <Component>{text}</Component>;
    case 'Tooltip':
      return (
        <Component title={str(p.title)}>
          <span>{children || text}</span>
        </Component>
      );
    case 'Popover':
      return (
        <Component trigger="click" title={str(p.title)} content={children}>
          {trigger}
        </Component>
      );
    case 'FloatingSurface':
      return <Component>{children}</Component>;
    case 'Modal':
      return (
        <>
          <Button {...common} onClick={() => setVisible(true)}>
            {label || str(p.title)}
          </Button>
          <Component
            centered
            rootClassName="moki-dialog-root"
            title={str(p.title)}
            open={visible}
            footer={null}
            onCancel={() => {
              setVisible(false);
              emit(false);
            }}
          >
            {children}
          </Component>
        </>
      );
    case 'Dropdown':
      return (
        <Component
          trigger={['click']}
          menu={{
            items: options.map(({ label, disabled }, key) => ({
              key: String(key),
              label,
              disabled,
            })),
            /** 响应插件按钮点击。 */
            onClick: ({ key }) => emit(options[Number(key)]?.value),
          }}
        >
          {trigger}
        </Component>
      );
    case 'Tree':
      return (
        <Component
          showIcon={false}
          treeData={treeData(p.nodes)}
          onSelect={(keys) => emit(keys[0])}
        />
      );
    case 'Image':
      return renderImage(str(p.src), label);
    case 'PreviewGroup':
      return <Component>{children}</Component>;
    case 'SearchHighlight':
      return <Component text={text || ''} query={str(p.query) || ''} />;
    case 'TaskRing':
      return <Component progress={Number.isFinite(value) ? value : undefined} />;
    case 'TaskStatusIndicator':
      return (
        <Component
          stage={str(p.stage)}
          label={label}
          progress={value}
          onClick={() => emit(value)}
        />
      );
    case 'PluginBadge':
      return <Component badge={{ text, color: str(p.color) }} />;
    case 'JsonCodeEditor':
      return (
        <Suspense fallback={null}>
          <Component value={str(value) || ''} onChange={emit} />
        </Suspense>
      );
    case 'AppMark':
      return <Component />;
    default:
      return null;
  }
}
