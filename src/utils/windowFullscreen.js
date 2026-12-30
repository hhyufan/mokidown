/**
 * 为窗口创建全屏切换控制器，切换期间的重复请求复用同一任务。
 * Windows 无边框窗口最大化时可能仍受工作区边界限制，进入全屏前先解除最大化，
 * 退出全屏或进入失败时恢复原先的最大化状态。
 */
export function createFullscreenController(windowHandle) {
  let pending = null;
  let restoreMaximized = false;
  /** 合并尚未完成的全屏切换请求，避免连续点击反复翻转。 */
  const toggle = () => {
    if (pending) return pending;
    pending = (async () => {
      if (await windowHandle.isFullscreen()) {
        await windowHandle.setFullscreen(false);
        if (restoreMaximized) await windowHandle.maximize();
        restoreMaximized = false;
      } else {
        const maximized = await windowHandle.isMaximized();
        if (maximized) await windowHandle.unmaximize();
        try {
          await windowHandle.setFullscreen(true);
          restoreMaximized = maximized;
        } catch (error) {
          if (maximized) await windowHandle.maximize();
          throw error;
        }
      }
    })().finally(() => {
      pending = null;
    });
    return pending;
  };
  return { toggle };
}
