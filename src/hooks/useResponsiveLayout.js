/** @file 根据运行平台、触控能力和视口尺寸选择响应式布局。 */

import { useEffect, useMemo, useState } from 'react';
import {
  isAndroidRuntime,
  isMobileViewport,
  isPortraitOrientation,
  isTouchLikeDevice,
  MOBILE_BREAKPOINT,
} from '@utils/platform';

/** 在同一次更新中读取平台和视口信息，避免混用不同时间点的状态。 */
function getSnapshot() {
  return {
    isAndroid: isAndroidRuntime(),
    isMobileLayout: isMobileViewport(),
    isPortrait: isPortraitOrientation(),
    isTouchLike: isTouchLikeDevice(),
  };
}

/**
 * 监听窗口尺寸、移动端断点和横竖屏变化，四项判断均未变化时复用原快照。
 * 移动布局由视口宽度决定，触控能力和 Android 标识单独提供。
 * @returns {{isAndroid:boolean,isMobileLayout:boolean,isPortrait:boolean,isTouchLike:boolean}} 平台、窄屏布局、竖屏和触控状态。
 */
export function useResponsiveLayout() {
  const [snapshot, setSnapshot] = useState(getSnapshot);

  useEffect(() => {
    const mq = window.matchMedia?.(`(max-width: ${MOBILE_BREAKPOINT}px)`);
    const orientationMq = window.matchMedia?.('(orientation: portrait)');
    // 所有订阅源共用一个刷新函数，确保派生状态保持一致。
    /** 按工作区宽度更新响应式布局。 */
    const update = () => {
      const next = getSnapshot();
      setSnapshot((previous) => (
        previous.isAndroid === next.isAndroid
        && previous.isMobileLayout === next.isMobileLayout
        && previous.isPortrait === next.isPortrait
        && previous.isTouchLike === next.isTouchLike ? previous : next
      ));
    };

    window.addEventListener('resize', update);
    mq?.addEventListener?.('change', update);
    orientationMq?.addEventListener?.('change', update);
    update();

    return () => {
      window.removeEventListener('resize', update);
      mq?.removeEventListener?.('change', update);
      orientationMq?.removeEventListener?.('change', update);
    };
  }, []);

  return useMemo(() => snapshot, [snapshot]);
}
