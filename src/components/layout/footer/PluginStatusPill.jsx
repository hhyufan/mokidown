import { useState } from 'react';
import { Dropdown, Tooltip } from '@components/ui';
import ChevronIcon from '@components/ui/ChevronIcon';
import usePluginContributions from '@store/usePluginContributions';
import useSteadyStatus from '@hooks/useSteadyStatus';
import './footer.scss';

/** 绘制插件忙碌状态。 */
const Spinner = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
    <path d="M12 3a9 9 0 1 0 9 9" />
  </svg>
);

/** 按声明顺序保留相邻的分组，默认命令作为首项。冒号不能出现在插件动作标识中。 */
function statusMenuItems(item, commands, activate) {
  const items = [];
  /** 追加可用的插件操作。 */
  const add = (key, action) => {
    const command = action?.command ?? item.command;
    const registered = typeof command === 'string' && commands[`${item.pluginId}:${command}`];
    items.push({
      key,
      label: action?.title || registered?.title || item.title || item.text,
      disabled: !registered || action?.disabled,
      /** 响应状态栏项目点击。 */
      onClick: () => activate(action),
    });
  };
  if (item.command) add(':default');
  let group = '';
  for (const action of item.actions) {
    const next = action.group || '';
    if (next !== group) {
      if (items.length) items.push({ key: `:divider:${action.id}`, type: 'divider' });
      if (next)
        items.push({
          key: `:group:${action.id}`,
          label: next,
          disabled: true,
          className: 'plugin-status__group',
        });
      group = next;
    }
    add(action.id, action);
  }
  return items;
}

/** 菜单只在声明了动作时挂载，打开期间按当前插件的命令注册状态更新可用项。 */
function StatusMenu({ item, onActivate, children }) {
  const [open, setOpen] = useState(false);
  const commands = usePluginContributions((state) => (open ? state.commands : null));
  /** 激活指定插件入口。 */
  const activate = (action) => {
    setOpen(false);
    if (action) onActivate?.(action);
    else onActivate?.();
  };
  return (
    <Dropdown
      trigger={['click']}
      placement="topRight"
      overlayClassName="plugin-status-menu"
      autoFocus
      open={open}
      onOpenChange={setOpen}
      menu={{ items: open ? statusMenuItems(item, commands, activate) : [] }}
    >
      {children(open)}
    </Dropdown>
  );
}

/** 单命令状态项保持直接点击。带动作时由菜单回传所选动作，默认命令不传参数。 */
export default function PluginStatusPill({ item: incoming, onActivate }) {
  const item = useSteadyStatus(incoming);
  const hasActions = Boolean(item.actions?.length);
  /** 触发绑定的插件命令。 */
  const trigger = (open) => (
    <Tooltip title={open ? null : item.title || item.text} mouseEnterDelay={0.3}>
      <button
        type="button"
        className={`plugin-status plugin-status--${item.tone || 'info'}${item.busy ? ' is-busy' : ''}`}
        onClick={hasActions ? undefined : () => onActivate?.()}
        aria-haspopup={hasActions ? 'menu' : undefined}
        aria-expanded={open}
      >
        <span className="plugin-status__icon">
          {item.busy ? (
            <Spinner />
          ) : item.icon ? (
            <span dangerouslySetInnerHTML={{ __html: item.icon }} />
          ) : (
            <span aria-hidden="true">●</span>
          )}
        </span>
        <span key={item.text} className="plugin-status__label">
          {item.text}
        </span>
        {hasActions && <ChevronIcon expanded={open} />}
      </button>
    </Tooltip>
  );
  if (!hasActions) return trigger();
  return (
    <StatusMenu item={item} onActivate={onActivate}>
      {trigger}
    </StatusMenu>
  );
}
