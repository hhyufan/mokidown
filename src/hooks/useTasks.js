import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import useUpdateStore from '@store/useUpdateStore';
import useLspStore, { availablePlugins } from '@store/useLspStore';
import usePluginContributions from '@store/usePluginContributions';
import useExtensionStore from '@store/useExtensionStore';
import useTaskPresence from './useTaskPresence';
import { useRuntimeLogStore } from '@/services/runtimeLogs';

const MB = 1048576;

// 与 LanguageServices 的 BUSY 保持一致：这些阶段算"正在进行"。
export const BUSY_PHASES = new Set([
  'preparing',
  'downloading',
  'extracting',
  'installing',
  'uninstalling',
]);
// 更新流程里带进度条（可能带百分比）的阶段。
export const TRANSFER_STAGES = new Set(['downloading', 'installing', 'restarting']);
// 更新流程里算"进行中"的阶段。
const ACTIVE_STAGES = new Set(['checking', 'downloading', 'installing', 'restarting']);
// 状态栏需要露出提示、但并非进行中的阶段。
const NOTICE_STAGES = new Set(['available', 'error']);
// 会作为一条任务列出来的阶段。"已是最新版本"是完成态：它已经被那条自动消失的
// 通知交代过了，再占一条任务只会让人以为还有事没做完。
const LISTED_STAGES = new Set([
  'checking',
  'available',
  'downloading',
  'installing',
  'restarting',
  'error',
]);

/**
 * 汇总应用更新、语言服务、扩展更新、插件任务和运行日志。
 *
 * 状态栏指示器与任务列表面板共用这里的结果，避免两处各自推导而慢慢漂移。
 * stage 决定活动状态和回退文案，percent 有值时才展示确定进度。
 * 只有当前插件已注册相应命令时，任务才带可执行的 command 和原始 args。
 *
 * @returns {{ tasks: object[], active: object|null }} active 是状态栏该显示的那一条
 */
export default function useTasks() {
  const { t } = useTranslation();
  const stage = useUpdateStore((s) => s.stage);
  const version = useUpdateStore((s) => s.version);
  const downloaded = useUpdateStore((s) => s.downloaded);
  const total = useUpdateStore((s) => s.total);
  const updateError = useUpdateStore((s) => s.error);
  const operations = useLspStore((s) => s.operations);
  const extensionUpdate = useExtensionStore((s) => s.updateState);
  const pendingExtensionUpdates = useExtensionStore((s) => s.pendingUpdates);
  const pluginTasks = usePluginContributions((s) => s.pluginTasks);
  const commands = usePluginContributions((s) => s.commands);
  const pluginTasksById = useMemo(
    () => new Map(pluginTasks.map((task) => [`${task.pluginId}:${task.id}`, task])),
    [pluginTasks],
  );
  const logCount = useRuntimeLogStore((s) => s.entries.length);

  const rawTasks = useMemo(() => {
    const list = [];

    if (LISTED_STAGES.has(stage)) {
      const percent =
        stage === 'downloading'
          ? total > 0
            ? Math.min(100, Math.floor((downloaded / total) * 100))
            : undefined
          : stage === 'restarting'
            ? 100
            : undefined;
      list.push({
        kind: 'update',
        id: 'update',
        stage,
        version,
        name: t('update.title'),
        status: t(`update.${stage}`, { version }),
        percent: TRANSFER_STAGES.has(stage) ? percent : undefined,
        showBar: TRANSFER_STAGES.has(stage),
        // 正在下载/安装/重启的更新中止不了（Tauri 的 downloadAndInstall 没有暴露
        // 中止入口），所以这些阶段不给关闭按钮；其余阶段关闭即回到空闲。
        close: ['available', 'error'].includes(stage) ? 'reset' : null,
        meta:
          stage === 'downloading'
            ? `${(downloaded / MB).toFixed(1)}${total > 0 ? ` / ${(total / MB).toFixed(1)}` : ''} MB`
            : '',
        error: updateError,
      });
    }

    for (const [id, task] of pluginTasksById) {
      list.push({
        kind: 'plugin-task',
        id,
        stage: 'pending',
        name: task.title,
        status: task.status,
        tone: task.tone,
        percent: task.progress,
        showBar: task.progress != null,
        pluginId: task.pluginId,
        close: null,
      });
    }

    if ((!extensionUpdate || extensionUpdate.stage === 'done') && pendingExtensionUpdates.length) {
      list.push({
        kind: 'extension',
        id: 'extension-update',
        stage: 'available',
        name: pendingExtensionUpdates.map((item) => item.entry.name).join('、'),
        status: t('extensions.updateAvailableCount', { count: pendingExtensionUpdates.length }),
        action: 'update-extension',
        entries: pendingExtensionUpdates.map((item) => item.entry),
        close: null,
      });
    }

    if (extensionUpdate && extensionUpdate.stage !== 'done') {
      list.push({
        kind: 'extension',
        id: 'extension-update',
        stage: extensionUpdate.stage,
        name: extensionUpdate.name,
        status: t(
          extensionUpdate.stage === 'checking' ? 'extensions.checking' : extensionUpdate.stage === 'updating'
            ? 'extensions.updating'
            : extensionUpdate.stage === 'done'
              ? 'extensions.updated'
              : 'extensions.updateFailed',
        ),
        percent: undefined,
        showBar: false,
        close: extensionUpdate.stage === 'error' ? 'dismiss' : null,
        meta: '',
        error: extensionUpdate.error || '',
      });
    }

    const state = useLspStore.getState();
    const names = new Map();
    for (const plugin of availablePlugins(state)) names.set(plugin.id, plugin.name);
    for (const plugin of state.installed) {
      if (!names.has(plugin.manifest.id)) names.set(plugin.manifest.id, plugin.manifest.name);
    }
    for (const [id, operation] of Object.entries(operations || {})) {
      const busy = BUSY_PHASES.has(operation?.phase);
      if (!busy && operation?.phase !== 'error') continue;
      list.push({
        kind: 'plugin',
        id,
        stage: operation.phase,
        name: names.get(id) || id,
        // 失败态不能沿用"安装"这种动作文案，否则"安装"和下面的报错自相矛盾。
        status: busy
          ? t(`languageServices.phase.${operation.phase}`)
          : t('tasks.pluginFailed'),
        percent: busy && Number.isFinite(operation.percent) ? operation.percent : undefined,
        showBar: busy,
        // 进行中的安装可以真的取消；已经失败的只是把这条记录去掉。
        close: busy ? 'cancel' : 'dismiss',
        meta: busy ? operation.text || '' : '',
        error: operation.phase === 'error' ? operation.text || '' : '',
      });
    }

    if (logCount) {
      list.push({
        kind: 'runtime-logs',
        id: 'runtime-logs',
        stage: 'pending',
        name: t('runtimeLogs.title'),
        status: t('runtimeLogs.pending', { count: logCount }),
        percent: undefined,
        showBar: false,
        close: 'discard-logs',
        meta: '',
      });
    }

    return list;
  }, [stage, version, downloaded, total, updateError, operations, extensionUpdate, pendingExtensionUpdates, pluginTasksById, logCount, t]);
  // 退场动画会序列化展示数据。命令参数可能含循环引用或 BigInt，在动画处理后再关联当前任务。
  // 已移除的任务即使仍在退场，也不能再次执行。
  const tasks = useTaskPresence(rawTasks).map((row) => {
    if (row.kind !== 'plugin-task') return row;
    const task = pluginTasksById.get(row.id);
    if (typeof task?.command !== 'string' || !commands[`${task.pluginId}:${task.command}`]) return row;
    return { ...row, action: 'plugin-command', command: task.command, args: task.args };
  });

  const active = useMemo(() => {
    // 优先"正在进行"的：更新在前（它可能已经跑到下载/安装），其次是语言服务；
    // 都没有时退回可更新/失败这类需要露个脸的提示。
    const running =
      tasks.find((task) => task.kind === 'update' && ACTIVE_STAGES.has(task.stage)) ||
      tasks.find((task) => task.kind === 'plugin' && BUSY_PHASES.has(task.stage));
    if (running) return running;
    const extensionTask =
      tasks.find((task) => task.kind === 'extension' && task.stage === 'updating')
      || tasks.find((task) => task.kind === 'extension');
    if (extensionTask) return extensionTask;
    const pluginTask = tasks.find((task) => task.kind === 'plugin-task');
    if (pluginTask) return pluginTask;
    return tasks.find((task) => task.kind === 'update' && NOTICE_STAGES.has(task.stage)) || null;
  }, [tasks]);

  return { tasks, active };
}
