import { useState } from 'react';
import PluginComponent from '@components/ui/LazyPluginComponent';
import usePluginContributions from '@store/usePluginContributions';
import useEditorStore from '@store/useEditorStore';
import { sendToPlugin } from '@utils/pluginBus';
import { PluginStrip } from '@components/ui/PluginStrip';

/** 仅向控件所属插件分发已登记的命令，忽略切换文档或替换控件后到达的事件。 */
function activate(slot, action) {
  const { slots, commands } = usePluginContributions.getState();
  if (!slots.includes(slot) || !commands[slot.pluginId + ':' + action.actionId]) return;
  if (slot.documentId && useEditorStore.getState().activeTabId !== slot.documentId) return;
  sendToPlugin(slot.pluginId, {
    type: 'command',
    id: action.actionId,
    args: { ...action, slotId: slot.id, documentId: slot.documentId },
  });
}

/** 所有子组件共用原插槽的权限和命令路由。保留稳定键以免更新消息时重置草稿。 */
function DrawerNode({ block, slot, drawer }) {
  return (
    <PluginComponent block={block} drawer={drawer} onAction={(action) => activate(slot, action)}>
      {block.children?.map((child, index) => (
        <DrawerNode key={child.id || child.component + index} block={child} slot={slot} />
      ))}
    </PluginComponent>
  );
}

/** 同一编辑区仅展开一个抽屉，折叠后仍可通过标题重新打开。 */
function Drawers({ slots }) {
  const [selected, setSelected] = useState();
  return (
    <div className="plugin-drawers">
      {slots.map((slot, index) => {
        const id = slot.pluginId + ':' + slot.id;
        const open = selected === undefined ? index === 0 : selected === id;
        /** 展开当前抽屉或保留全局收起状态。 */
        const onToggle = (next) => setSelected(next ? id : null);
        return (
          <DrawerNode key={id} slot={slot} block={slot.items[0]} drawer={{ open, onToggle }} />
        );
      })}
    </div>
  );
}

/** 将当前文档可见的贡献合并成一行，没有贡献时不占用布局空间。 */
export default function PluginSlot({ position }) {
  const slots = usePluginContributions((state) => state.slots);
  const active = useEditorStore((state) => state.activeTabId);
  const visible = slots?.filter(
    (entry) => entry.position === position && (!entry.documentId || entry.documentId === active),
  );
  if (!visible?.length) return null;
  if (position === 'editor.drawer') return <Drawers slots={visible} />;
  return (
    <div className="plugin-strip" data-position={position}>
      {visible.map((slot) => (
        <PluginStrip
          key={slot.pluginId + ':' + slot.id}
          items={slot.items}
          onAction={(action) => activate(slot, action)}
        />
      ))}
    </div>
  );
}
