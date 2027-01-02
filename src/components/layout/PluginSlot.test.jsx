import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import useEditorStore from '@store/useEditorStore';
import usePluginContributions from '@store/usePluginContributions';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import { validateSlot } from '@/services/pluginSlots';
import PluginSlot from './PluginSlot';

const plugin = 'test.review';
const other = 'test.other';
const contributions = usePluginContributions.getState();

afterEach(() => {
  cleanup();
  for (const id of [plugin, other]) {
    unregisterPluginSender(id);
    contributions.clearPlugin(id);
  }
  useEditorStore.setState({ activeTabId: null });
});

it('按活动文档显示插槽，重名命令只发送给贡献控件的插件', async () => {
  const send = vi.fn();
  const otherSend = vi.fn();
  registerPluginSender(plugin, send);
  registerPluginSender(other, otherSend);
  useEditorStore.setState({ activeTabId: 'a' });
  const id = 'review.run';
  contributions.registerCommand(other, { id });
  const slot = validateSlot({
    id: 'review.bar',
    documentId: 'b',
    position: 'editor.bottom',
    items: [
      { type: 'component', component: 'Button', id, props: { label: '复查', value: 'notes' } },
    ],
  });
  contributions.setSlot(plugin, slot);
  const { container } = render(<PluginSlot position="editor.bottom" />);
  expect(container).toBeEmptyDOMElement();
  act(() => useEditorStore.setState({ activeTabId: 'b' }));
  const button = await screen.findByRole('button', { name: '复查' }, { timeout: 5000 });
  fireEvent.click(button);
  expect(send).not.toHaveBeenCalled();
  contributions.registerCommand(plugin, { id });
  fireEvent.click(button);
  expect(send).toHaveBeenCalledWith({
    type: 'command',
    id,
    args: { type: 'uiAction', actionId: id, slotId: slot.id, documentId: 'b', value: 'notes' },
  });
  expect(otherSend).not.toHaveBeenCalled();
  act(() => contributions.removeContribution(plugin, 'slots', slot.id));
  expect(container).toBeEmptyDOMElement();
});
