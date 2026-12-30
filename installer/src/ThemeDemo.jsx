import i18n from '../../src/i18n';
import { MoonOutlined, SunOutlined } from '../../src/components/ui/icons';
import { useEffect, useState } from 'react';
import useDemoComplete from './useDemoComplete';

/** 为示例内容应用选定主题。 */
function ThemeFrame({ dark, children }) {
  return (
    <div className="scene-theme-frame" data-theme={dark ? 'dark' : 'light'}>
      {children}
      <div className="scene-theme-footer">
        <span className="scene-theme-switch" aria-label={dark ? i18n.t('theme.switchLight') : i18n.t('theme.switchDark')}>
          {dark ? <SunOutlined /> : <MoonOutlined />}
        </span>
        <span>{dark ? i18n.t('theme.dark') : i18n.t('theme.light')}</span>
        <span>UTF-8 · LF</span>
      </div>
    </div>
  );
}

/**
 * 在演示区域内交替展示同一内容的明暗主题。首次切回浅色的动画结束后通知父级，
 * 启用减少动态效果时跳过动画并直接标记完成。
 */
export default function ThemeDemo({ children, onComplete }) {
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const [dark, setDark] = useState(false);
  const [reveal, setReveal] = useState(null);
  const [finished, setFinished] = useState(reduced);
  useEffect(() => {
    if (reduced) return undefined;
    // Loop the sun/moon ripple while the slide stays visible.
    let timers = [];
    /** 轮换预览配色。 */
    const cycle = () => {
      setReveal('dark');
      timers = [setTimeout(() => setReveal('light'), 1800), setTimeout(cycle, 3600)];
    };
    timers = [setTimeout(cycle, 600)];
    return () => timers.forEach(clearTimeout);
  }, [reduced]);
  useDemoComplete(finished, onComplete);
  // The app reveals the new theme from its bottom-left toggle using a 300ms circle.
  return (
    <div
      className="scene-surface scene-editor-card scene-theme-demo"
      data-theme={dark ? 'dark' : 'light'}
      data-theme-state={reveal ? 'ripple' : dark ? 'dark' : 'light'}
      data-complete={finished}
    >
      <ThemeFrame dark={dark}>{children}</ThemeFrame>
      {reveal && (
        <div
          key={reveal}
          className="scene-theme-ripple"
          data-theme={reveal}
          aria-hidden="true"
          onAnimationEnd={(event) => {
            // 只认覆盖层自己的动画：animationend 会从子元素冒泡上来。
            if (event.target !== event.currentTarget) return;
            // 切底色后保留覆盖层，直到下一次循环把它替换掉：撤掉覆盖层
            // 的那一帧浏览器可能还在用旧的浅色变量重绘，就会闪一帧白边。
            setDark(reveal === 'dark');
            if (reveal === 'light') setFinished(true);
          }}
        >
          <ThemeFrame dark={reveal === 'dark'}>{children}</ThemeFrame>
        </div>
      )}
    </div>
  );
}
