import { useTranslation } from 'react-i18next';
import TaskRing from './TaskRing';
import './task-status-indicator.scss';

// 进行中的阶段：检测更新、下载/安装/重启，以及语言服务的安装与卸载。
const activeStages = new Set([
  'checking',
  'updating',
  'downloading',
  'installing',
  'restarting',
  'preparing',
  'extracting',
  'uninstalling',
]);

/**
 * 显示任务面板入口。已知进行中阶段使用进度圆环，其他阶段显示普通任务图标。
 * @param {Object} props 按钮和任务状态。
 * @param {string} [props.stage] 更新或语言服务任务的阶段标识。
 * @param {string} [props.label] 按钮文字及无障碍名称，省略时根据阶段生成本地化文案。
 * @param {number} [props.progress] 任务进度百分比，未知时省略。
 * @param {boolean} [props.expanded] 关联面板的展开状态，只用于无障碍提示。
 * @param {import('react').MouseEventHandler<HTMLButtonElement>} [props.onClick] 由调用方处理面板开关。
 * @param {boolean} [props.leaving] 应用退出样式，实际卸载由调用方负责。
 * @returns {JSX.Element} 带状态文字的任务按钮。
 */
export default function TaskStatusIndicator({
  stage,
  label,
  progress,
  expanded,
  onClick,
  leaving,
}) {
  const { t } = useTranslation();
  const active = activeStages.has(stage);
  const text = label || (active ? t(`tasks.${stage}`) : t('tasks.title'));
  return (
    <button
      type="button"
      className={`task-status-indicator${active ? ' is-active' : ''}${leaving ? ' is-leaving' : ''}`}
      aria-label={text}
      aria-expanded={expanded}
      onClick={onClick}
    >
      {active ? (
        <TaskRing progress={progress} />
      ) : (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <path d="M9 6h12M9 12h12M9 18h12M3 6h2M3 12h2M3 18h2" />
        </svg>
      )}
      <span>{text}</span>
    </button>
  );
}
