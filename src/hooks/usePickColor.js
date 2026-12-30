import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { hsvToRgb, parseColor } from '@utils/color';
import { isWindowsTauri } from '@utils/platform';

export const COLOR_PICK_PREVIEW_EVENT = 'color-picker:preview';
export const COLOR_PICK_PICKED_EVENT = 'color-picker:picked';
export const COLOR_PICK_CANCELLED_EVENT = 'color-picker:cancelled';

/** 区分主动取消与取色异常。 */
function isAbortError(error) {
  return typeof error === 'object' && error !== null && error.name === 'AbortError';
}

/** 使用浏览器吸管读取屏幕颜色。 */
async function pickWithEyeDropper(signal) {
  if (typeof window === 'undefined' || typeof window.EyeDropper !== 'function') {
    return { status: 'unavailable' };
  }
  try {
    const result = await new window.EyeDropper().open({ signal });
    if (signal.aborted || !result?.sRGBHex) return { status: 'cancelled' };
    return { status: 'picked', color: result.sRGBHex };
  } catch (error) {
    if (isAbortError(error)) return { status: 'cancelled' };
    return { status: 'unavailable' };
  }
}

/** 从当前主题取得放大镜配色。 */
function readLoupePalette(style) {
  const fill = parseColor(style.getPropertyValue('--surface'));
  const accent = parseColor(style.getPropertyValue('--accent'));
  const opacity = Number.parseFloat(style.getPropertyValue('--moki-control-border-opacity')) / 100;
  if (!fill || !accent || !Number.isFinite(opacity)) return undefined;

  const surface = Object.values(hsvToRgb(fill));
  const blue = Object.values(hsvToRgb(accent));
  const border = surface.map((channel, index) =>
    Math.round(channel * (1 - opacity) + blue[index] * opacity),
  );
  return { surface, border };
}

// 放大镜取样直接读取屏幕像素，不受取色窗口背景影响。
/** 获取放大镜需要的背景信息。 */
async function readLoupeWallpaper(style, signal) {
  if (!document.body.classList.contains('moki-has-background')) return undefined;
  try {
    const source = style.getPropertyValue('--moki-background-image').trim();
    const opacity = Number(style.getPropertyValue('--moki-background-opacity'));
    if (!source.startsWith('url(') || !(opacity > 0)) return undefined;

    const image = new Image();
    image.src = JSON.parse(source.slice(4, -1));
    await image.decode();
    if (signal.aborted) return undefined;
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
    if (!context) return undefined;
    context.fillStyle = style.getPropertyValue('--moki-background-base').trim();
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.globalAlpha = Math.min(1, opacity);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const rgba = context.getImageData(0, 0, canvas.width, canvas.height).data;
    let binary = '';
    // 浮层底色不透明，只需编码 RGB 通道。
    for (let index = 0; index < rgba.length; index += 4) {
      binary += String.fromCharCode(rgba[index], rgba[index + 1], rgba[index + 2]);
    }
    return { width: canvas.width, height: canvas.height, pixels: btoa(binary) };
  } catch {
    return undefined;
  }
}

/** 连接系统取色会话与界面预览。 */
async function runNativeSession(onPreview, signal) {
  const sessionId = crypto.randomUUID();
  const cancelled = { status: 'cancelled' };
  let settle;
  const settled = new Promise((resolve) => {
    settle = resolve;
  });
  /** 通知原生端终止采样。 */
  const abort = () => settle(cancelled);
  signal.addEventListener('abort', abort, { once: true });
  const unlisten = [];
  let started = false;
  try {
    for (const name of [COLOR_PICK_PREVIEW_EVENT, COLOR_PICK_PICKED_EVENT, COLOR_PICK_CANCELLED_EVENT]) {
      if (signal.aborted) return cancelled;
      unlisten.push(await listen(name, ({ payload }) => {
        if (signal.aborted || payload?.sessionId !== sessionId) return;
        if (name === COLOR_PICK_PREVIEW_EVENT) {
          if (payload.color) onPreview(payload.color);
        } else {
          settle(payload.color ? { status: 'picked', color: payload.color } : cancelled);
        }
      }));
    }
    const style = getComputedStyle(document.documentElement);
    const palette = readLoupePalette(style);
    const wallpaper = await Promise.race([readLoupeWallpaper(style, signal), settled]);
    if (signal.aborted) return cancelled;
    await invoke('start_color_pick', { sessionId, palette, wallpaper });
    started = true;
    return await settled;
  } catch {
    return signal.aborted ? cancelled : { status: 'unavailable' };
  } finally {
    signal.removeEventListener('abort', abort);
    for (const stop of unlisten) stop();
    if (started) {
      await invoke('stop_color_pick', { sessionId }).catch(() => {});
    }
  }
}

/**
 * 从屏幕拾取颜色并提供实时预览和忙碌状态。优先使用 Tauri 原生采样器，
 * 其他环境尝试浏览器 EyeDropper 接口。
 */
export function usePickColor() {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const sessionRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionRef.current?.abort();
    };
  }, []);

  /** 选择可用的取色方式。 */
  const pick = useCallback(async () => {
    if (sessionRef.current || document.hidden) return { status: 'cancelled' };
    const controller = new AbortController();
    const { signal } = controller;
    sessionRef.current = controller;
    /** 取消当前颜色选择。 */
    const cancel = () => controller.abort();
    /** 视图不可见时结束取色。 */
    const checkVisibility = () => { if (document.hidden) cancel(); };
    /** 响应取色期间的退出键。 */
    const onKeyDown = (event) => { if (event.key === 'Escape') cancel(); };
    window.addEventListener('blur', cancel);
    window.addEventListener('pagehide', cancel);
    window.addEventListener('keydown', onKeyDown);
    document.addEventListener('visibilitychange', checkVisibility);
    if (mountedRef.current) {
      setBusy(true);
      setPreview(null);
    }
    try {
      const result = isWindowsTauri()
        ? await runNativeSession((color) => {
          if (mountedRef.current) setPreview(color);
        }, signal)
        : await pickWithEyeDropper(signal);
      return signal.aborted ? { status: 'cancelled' } : result;
    } finally {
      window.removeEventListener('blur', cancel);
      window.removeEventListener('pagehide', cancel);
      window.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('visibilitychange', checkVisibility);
      sessionRef.current = null;
      if (mountedRef.current) {
        setBusy(false);
        setPreview(null);
      }
    }
  }, []);

  return { busy, preview, pick };
}
