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

/** 将当前文档可见的贡献合并成一行，没有贡献时不占用布局空间。 */
export default function PluginSlot({ position }) {
  const slots = usePluginContributions((state) => state.slots);
  const active = useEditorStore((state) => state.activeTabId);
  const visible = slots?.filter(
    (entry) => entry.position === position && (!entry.documentId || entry.documentId === active),
  );
  if (!visible?.length) return null;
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
