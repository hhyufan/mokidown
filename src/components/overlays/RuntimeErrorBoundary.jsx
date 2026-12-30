import { Component } from 'react';
import { useTranslation } from 'react-i18next';
import { reportReactError, useRuntimeLogStore } from '@/services/runtimeLogs';

/** 展示可恢复的运行异常界面。 */
function RuntimeFailure({ retry }) {
  const { t } = useTranslation();
  return <section className="runtime-logs__fallback" role="status">
    <p>{t('runtimeLogs.interrupted')}</p>
    <button type="button" onClick={useRuntimeLogStore.getState().show}>{t('runtimeLogs.view')}</button>
    <button type="button" onClick={retry}>{t('runtimeLogs.retry')}</button>
  </section>;
}

/** 记录子树渲染异常并提供日志与重试入口。局部错误仅重建子树，根组件错误重试时重新加载窗口。 */
export default class RuntimeErrorBoundary extends Component {
  /** 子树失败后保持错误界面，直到用户主动重试或边界重新挂载。 */
  state = { failed: false };

  /** 渲染阶段返回切换到错误界面的状态，日志等副作用留给提交阶段。 */
  static getDerivedStateFromError() {
    return { failed: true };
  }

  /** 提交错误界面后记录异常和组件栈。根边界同时解除启动超时监测，最后通知外层处理失败。 */
  componentDidCatch(error, info) {
    reportReactError(error, info);
    if (this.props.root) window.__mokiRuntimeLogs?.ready();
    this.props.onFailure?.();
  }

  /** 正常时返回子树，失败时显示日志和重试入口。重试局部子树会清除失败状态，根边界则重载窗口。 */
  render() {
    if (!this.state.failed) return this.props.children;
    return <RuntimeFailure retry={() => {
      if (this.props.root) window.location.reload();
      else this.setState({ failed: false });
    }} />;
  }
}
