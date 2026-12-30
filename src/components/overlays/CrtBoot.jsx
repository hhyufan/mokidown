import { useEffect } from 'react';
import './crt-boot.scss';

/** 在已挂载的工作区播放入场动画，结束后调用 onDone，提前卸载时清除计时和动画类。 */
export default function CrtBoot({ onDone }) {
  useEffect(() => {
    const root = document.querySelector('.app');
    root?.classList.add('workspace-arriving');
    const timer = setTimeout(() => {
      root?.classList.remove('workspace-arriving');
      onDone?.();
    }, 850);
    return () => {
      clearTimeout(timer);
      root?.classList.remove('workspace-arriving');
    };
  }, [onDone]);
  return (
    <div className="workspace-entry" aria-hidden="true">
      <span />
    </div>
  );
}
