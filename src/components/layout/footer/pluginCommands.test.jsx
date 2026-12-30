import * as React from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createContributions } from '@/services/extension/createContributions';
import usePluginContributions from '@store/usePluginContributions';
import useEditorStore from '@store/useEditorStore';
import useUpdateStore from '@store/useUpdateStore';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import TaskList from '@components/overlays/TaskList';
import i18n from '@/i18n';
import Footer from './Footer';

vi.mock('@hooks/useFileManager', () => ({
  /** 提供用例所需的文件操作替身，隔离真实文件管理器。 */
  useFileManager: () => ({}),
}));

const sender = vi.fn();
const otherSender = vi.fn();
/** 创建提供页脚命令的测试插件。 */
const plugin = (id) =>
  createContributions({
    pkg: { id, format: 'mokidown-extension-v2' },
    permit: vi.fn(),
  });
const first = plugin('first');
const second = plugin('second');
const command = { id: 'notes.open', title: '打开文档' };
const initial = usePluginContributions.getState();

beforeEach(async () => {
  vi.stubGlobal('React', React);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      /** 模拟观察器开始监听目标节点，便于用例控制通知时机。 */
      observe() {}
      /** 模拟目标节点从观察集合移除。 */
      unobserve() {}
      /** 模拟组件卸载时解除观察器订阅。 */
      disconnect() {}
    },
  );
  useEditorStore.setState({ activeTabId: 'file', tabRenderList: [] });
  useUpdateStore.setState({ open: true, stage: 'idle' });
  registerPluginSender('first', sender);
  registerPluginSender('second', otherSender);
  await first('command.register', command);
  await second('command.register', command);
});

afterEach(() => {
  cleanup();
  usePluginContributions.setState(initial, true);
  unregisterPluginSender('first');
  unregisterPluginSender('second');
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

it('同名任务分别向所属插件发送参数，不对结构化克隆值做 JSON 序列化', async () => {
  const task = { id: 'notes.task', command: command.id };
  const args = { revision: 42n };
  args.self = args;
  await first('task.add', { ...task, title: '本地', args });
  await second('task.add', { ...task, title: '云端', args: false });
  render(<TaskList />);
  const run = screen.getAllByRole('button', { name: i18n.t('tasks.run') });
  fireEvent.click(run[0]);
  fireEvent.click(run[1]);
  expect(sender).toHaveBeenCalledWith({ type: 'command', id: command.id, args });
  expect(otherSender).toHaveBeenCalledWith({ type: 'command', id: command.id, args: false });
});

it('仅当前插件的已注册命令可执行，移除任务后退场动画不保留执行入口', async () => {
  const task = { id: 'notes.task', title: '同步文档' };
  await first('task.add', task);
  render(<TaskList />);
  /** 触发已注册的页脚命令并观察结果。 */
  const run = () => screen.queryByRole('button', { name: i18n.t('tasks.run') });
  expect(run()).toBeNull();
  await act(async () => {
    await first('command.unregister', command);
    await first('task.add', { ...task, command: command.id });
  });
  expect(run()).toBeNull();
  await act(async () => first('command.register', command));
  expect(run()).toBeVisible();
  await act(async () => first('task.remove', task));
  expect(run()).toBeNull();
  expect(sender).not.toHaveBeenCalled();
  expect(otherSender).not.toHaveBeenCalled();
});

it('插件任务沿用任务面板已有的警告和错误样式', async () => {
  await first('task.add', { id: 'warning', title: '等待', status: '需要确认', tone: 'warning' });
  await first('task.add', { id: 'failure', title: '失败', status: '保存失败', tone: 'error' });
  await first('task.add', { id: 'normal', title: '处理', status: '处理中' });
  render(<TaskList />);
  expect(screen.getByText('需要确认')).toHaveClass('task-warning');
  expect(screen.getByRole('alert')).toHaveTextContent('保存失败');
  expect(screen.getByText('保存失败')).toHaveClass('task-error');
  expect(screen.getByText('处理中')).toHaveClass('task-status');
});

it('状态栏菜单按组展示动作，点击时使用动作自身的命令和参数', async () => {
  await first('command.register', { id: 'notes.choose', title: '选择' });
  const actions = [
    { id: 'local', group: '工作区', title: '使用本地', command: 'notes.choose', args: null },
    { id: 'cloud', group: '工作区', title: '使用远端', command: 'notes.choose', disabled: true },
    { id: 'new', group: '其他', title: '创建副本', command: 'notes.copy' },
  ];
  await second('command.register', { id: 'notes.copy', title: '复制' });
  await first('statusBar.addItem', {
    id: 'notes.status',
    text: '待同步',
    command: command.id,
    args: { file: 12 },
    actions,
  });
  render(<Footer />);
  const trigger = screen.getByRole('button', { name: '待同步' });
  fireEvent.click(trigger);
  expect(sender).not.toHaveBeenCalled();
  const menu = within(await screen.findByRole('menu'));
  expect(menu.getAllByText('工作区')).toHaveLength(1);
  for (const name of ['使用远端', '创建副本']) {
    const item = menu.getByRole('menuitem', { name });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(item);
  }
  expect(sender).not.toHaveBeenCalled();
  expect(otherSender).not.toHaveBeenCalled();
  fireEvent.click(menu.getByRole('menuitem', { name: '使用本地' }));
  expect(sender).toHaveBeenCalledExactlyOnceWith({
    type: 'command',
    id: 'notes.choose',
    args: null,
  });
  fireEvent.click(trigger);
  fireEvent.click(await screen.findByRole('menuitem', { name: command.title }));
  expect(sender).toHaveBeenLastCalledWith({ type: 'command', id: command.id, args: { file: 12 } });
});

it('仅含动作的状态项按文档显示，菜单打开期间注销命令后立即失效', async () => {
  const status = {
    id: 'notes.status',
    text: '当前文档',
    documentId: 'file',
    actions: [{ id: 'choice', command: command.id, title: '查看改动', args: { rev: 3 } }],
  };
  await first('statusBar.addItem', status);
  render(<Footer />);
  const button = screen.getByRole('button', { name: '当前文档' });
  fireEvent.click(button);
  fireEvent.click(await screen.findByRole('menuitem', { name: '查看改动' }));
  expect(sender).toHaveBeenCalledExactlyOnceWith({
    type: 'command',
    id: command.id,
    args: { rev: 3 },
  });
  fireEvent.click(button);
  await act(async () => first('command.unregister', command));
  const disabled = await screen.findByRole('menuitem', { name: '查看改动' });
  expect(disabled).toHaveAttribute('aria-disabled', 'true');
  fireEvent.click(disabled);
  expect(sender).toHaveBeenCalledTimes(1);
  act(() => useEditorStore.setState({ activeTabId: 'other' }));
  expect(screen.queryByRole('menu')).toBeNull();
  expect(screen.queryByRole('button', { name: '当前文档' })).toBeNull();
});

it('无额外动作的状态项仍直接执行默认命令，不借用其他插件的同名命令', async () => {
  await first('statusBar.addItem', {
    id: 'notes.status',
    text: '当前文档',
    command: command.id,
    args: 0,
    actions: [],
  });
  render(<Footer />);
  const button = screen.getByRole('button', { name: '当前文档' });
  expect(button).not.toHaveAttribute('aria-haspopup');
  fireEvent.click(button);
  expect(sender).toHaveBeenCalledExactlyOnceWith({ type: 'command', id: command.id, args: 0 });
  expect(screen.queryByRole('menu')).toBeNull();
  await act(async () => first('command.unregister', command));
  fireEvent.click(button);
  expect(sender).toHaveBeenCalledTimes(1);
  expect(otherSender).not.toHaveBeenCalled();
});
