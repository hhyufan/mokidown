import { normalizePluginBadge } from '@utils/pluginBadge';

const positions = new Set([
  'explorer.top',
  'editor.top',
  'editor.bottom',
  'status.left',
  'status.right',
]);
const passive = new Set(['Text', 'Tag', 'PluginBadge', 'TaskRing']);
const controls = new Set(['Button', 'Select', 'Switch', 'Segmented']);
const identifier = /^[a-z0-9][a-z0-9.-]{1,80}$/i;

/** 提取紧凑栏位可用的短文本，禁止把对象当成 React 子节点。 */
function short(value) {
  return typeof value === 'string' ? value.slice(0, 80) : undefined;
}

/** 只传递宿主控件需要的标量，不保留插件提供的样式、事件、子树或额外元数据。 */
function item(node, file) {
  if (node?.type !== 'component' || node.children != null) return null;
  const { component, id } = node;
  const input = node.props || {};
  const label = short(input.label);
  const props = { text: short(input.text) ?? label, label, size: 'small' };
  const value = Number.isFinite(input.value) ? input.value : short(input.value);
  const interactive = !file && controls.has(component);
  if (interactive) {
    if (typeof id !== 'string' || !identifier.test(id) || !label?.trim()) return null;
    Object.assign(props, {
      disabled: !!input.disabled,
      checked: !!input.checked,
      value,
      icon: short(input.icon),
      variant: 'text',
      loading: !!input.loading,
    });
    if (component === 'Select' || component === 'Segmented') {
      if (!Array.isArray(input.options) || !input.options.length || input.options.length > 32)
        return null;
      props.options = input.options.map((option) => ({
        value: Number.isFinite(option?.value) ? option.value : short(option?.value),
        label: short(option?.label),
        disabled: !!option?.disabled,
      }));
      if (props.options.some((option) => option.value === undefined)) return null;
    }
  } else {
    if (!passive.has(component) && (file || component !== 'DyeText')) return null;
    if (component === 'TaskRing') {
      if (!Number.isFinite(value)) return null;
      props.value = Math.min(100, Math.max(0, value));
    } else if (!props.text?.trim()) return null;
    if (component === 'PluginBadge' || component === 'DyeText') {
      const badge = normalizePluginBadge({ text: props.text, color: short(input.color) });
      if (!badge) return null;
      props.color = badge.color;
    }
  }
  return { type: 'component', component, props, ...(interactive && { id }) };
}

/** 文件行不接受交互控件，避免操作冒泡误打开文件。没有可用装饰时回退到单个徽章。 */
export function fileTrailing(items) {
  if (!Array.isArray(items)) return [];
  return items
    .slice(0, 2)
    .map((node) => item(node, true))
    .filter(Boolean);
}

/** 整组校验后再替换原插槽，避免错误字段导致既有工具栏消失或文档范围扩大。 */
export function validateSlot({ id, position, documentId, items }) {
  if (typeof id !== 'string' || !identifier.test(id) || !positions.has(position))
    throw new Error('Invalid slot id or position');
  if (documentId !== undefined && (typeof documentId !== 'string' || !documentId.trim()))
    throw new Error('Invalid slot document');
  if (!Array.isArray(items) || !items.length || items.length > 6)
    throw new Error('Invalid slot size');
  const nodes = Array.from(items, (node) => item(node, false));
  if (nodes.includes(null)) throw new Error('Invalid slot component');
  return { id, position, documentId, items: nodes };
}
