import PluginComponent from './LazyPluginComponent';
import PluginBadge from './PluginBadge';
import './plugin-strip.scss';

/** 文件行、应用插槽和文档示例使用同一份已校验的控件描述。 */
export function PluginStrip({ items, onAction }) {
  return items.map((block, index) => (
    <span key={index} className="plugin-strip__item">
      <PluginComponent block={block} onAction={onAction} />
    </span>
  ));
}

/** 优先显示行尾组件，兼容旧插件的单个状态标记与搜索结果标签。 */
export function FileTrailing({ file, variant = 'status' }) {
  if (!file.pluginTrailing?.length)
    return <PluginBadge badge={file.pluginBadge} variant={variant} />;
  return (
    <span className="plugin-strip plugin-strip--file">
      <PluginStrip items={file.pluginTrailing} />
    </span>
  );
}
