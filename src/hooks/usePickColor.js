import { useCallback, useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { hsvToRgb, parseColor } from '@utils/color';

export const COLOR_PICK_PREVIEW_EVENT = 'color-picker:preview';
export const COLOR_PICK_PICKED_EVENT = 'color-picker:picked';
export const COLOR_PICK_CANCELLED_EVENT = 'color-picker:cancelled';

function isTauriRuntime() {
  return typeof window !== 'undefined' && Boolean(window.__TAURI_INTERNALS__);
}

function isAbortError(error) {
  return typeof error === 'object' && error !== null && error.name === 'AbortError';
}

async function pickWithEyeDropper() {
  if (typeof window === 'undefined' || typeof window.EyeDropper !== 'function') {
    return { status: 'unavailable' };
  }
  try {
    const result = await new window.EyeDropper().open();
    if (!result?.sRGBHex) return { status: 'cancelled' };
    return { status: 'picked', color: result.sRGBHex };
  } catch (error) {
    if (isAbortError(error)) return { status: 'cancelled' };
    return { status: 'unavailable' };
  }
}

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

// The loupe samples screen pixels independently from its wallpaper.
async function readLoupeWallpaper(style) {
  if (!document.body.classList.contains('moki-has-background')) return undefined;
  try {
    const source = style.getPropertyValue('--moki-background-image').trim();
    const opacity = Number(style.getPropertyValue('--moki-background-opacity'));
    if (!source.startsWith('url(') || !(opacity > 0)) return undefined;

    const image = new Image();
    image.src = JSON.parse(source.slice(4, -1));
    await image.decode();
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
    // Encode RGB only since the shared popup design uses an opaque base.
    for (let index = 0; index < rgba.length; index += 4) {
      binary += String.fromCharCode(rgba[index], rgba[index + 1], rgba[index + 2]);
    }
    return { width: canvas.width, height: canvas.height, pixels: btoa(binary) };
  } catch {
    return undefined;
  }
}

async function runNativeSession(onPreview, settleRef) {
  const settled = new Promise((resolve) => {
    settleRef.current = resolve;
  });
  const unlisten = [];
  let started = false;
  try {
    unlisten.push(
      await listen(COLOR_PICK_PREVIEW_EVENT, (event) => {
        if (event?.payload?.color) onPreview(event.payload.color);
      }),
      await listen(COLOR_PICK_PICKED_EVENT, (event) => {
        if (event?.payload?.color) {
          settleRef.current?.({ status: 'picked', color: event.payload.color });
        } else {
          settleRef.current?.({ status: 'cancelled' });
        }
      }),
      await listen(COLOR_PICK_CANCELLED_EVENT, () => {
        settleRef.current?.({ status: 'cancelled' });
      }),
    );
    const style = getComputedStyle(document.documentElement);
    const palette = readLoupePalette(style);
    const wallpaper = await readLoupeWallpaper(style);
    if (!settleRef.current) return await settled;
    await invoke('start_color_pick', { palette, wallpaper });
    started = true;
    return await settled;
  } catch {
    return { status: 'unavailable' };
  } finally {
    settleRef.current = null;
    for (const stop of unlisten) stop();
    if (started) {
      await invoke('stop_color_pick').catch(() => {});
    }
  }
}

/**
 * Samples a colour from anywhere on screen via Tauri's native sampler when
 * available, or falls back to the browser EyeDropper API.
 */
export function usePickColor() {
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(null);
  const runningRef = useRef(false);
  const settleRef = useRef(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (runningRef.current) {
        runningRef.current = false;
        settleRef.current?.({ status: 'cancelled' });
        settleRef.current = null;
        if (isTauriRuntime()) {
          void invoke('stop_color_pick').catch(() => {});
        }
      }
    };
  }, []);

  const pick = useCallback(async () => {
    if (runningRef.current) return { status: 'cancelled' };
    runningRef.current = true;
    if (mountedRef.current) {
      setBusy(true);
      setPreview(null);
    }
    try {
      if (isTauriRuntime()) {
        return await runNativeSession((color) => {
          if (mountedRef.current) setPreview(color);
        }, settleRef);
      }
      return await pickWithEyeDropper();
    } finally {
      runningRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
        setPreview(null);
      }
    }
  }, []);

  return { busy, preview, pick };
}
