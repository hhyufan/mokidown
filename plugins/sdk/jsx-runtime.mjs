import { ui } from './index.mjs';

export const Fragment = Symbol('MokiDown.Fragment');

/** JSX 只生成宿主认可的控件数据，不在沙箱创建 DOM 或执行字符串事件。 */
export function jsx(tag, props = {}) {
  if (typeof tag === 'function') return tag(props);
  const { children, ...values } = props;
  const nodes = [children]
    .flat(Infinity)
    .filter((item) => item != null && typeof item !== 'boolean');
  /** 判断子节点能否作为文本展示。 */
  const isText = (item) => typeof item === 'string' || typeof item === 'number';
  /** 将 JSX 子项规范化为插件节点。 */
  const toNode = (item) => (isText(item) ? ui.component('Text', { text: String(item) }) : item);
  if (tag === Fragment) return nodes.map(toNode);
  const name = tag[0].toUpperCase() + tag.slice(1);
  if (
    nodes.length &&
    nodes.every(isText) &&
    !['EditorDrawer', 'MessageList', 'Space', 'Compact', 'FloatingSurface', 'ScrollArea'].includes(
      name,
    )
  ) {
    const prop = [
      'Text',
      'Paragraph',
      'Tag',
      'Alert',
      'DyeText',
      'MessageBubble',
      'DiffBlock',
      'Typewriter',
    ].includes(name)
      ? 'text'
      : 'label';
    values[prop] ??= nodes.join('');
    return ui.component(name, values);
  }
  return ui.component(name, values, nodes.length ? nodes.map(toNode) : undefined);
}

export { jsx as jsxs };
