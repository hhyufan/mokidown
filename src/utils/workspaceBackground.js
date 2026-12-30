import lightWallpaper from '@/assets/backgrounds/mokidown-light.webp?no-inline';
import darkWallpaper from '@/assets/backgrounds/mokidown-dark.webp?no-inline';

export const DEFAULT_BACKGROUND_TRANSPARENCY = Object.freeze({ dark: 40, light: 40 });

/** 按深浅主题分别校验内置壁纸透明度，限制在 0 到 100 之间，无效值取对应主题的默认值。 */
export function normalizeDefaultBackgroundTransparency(values) {
  return Object.fromEntries(
    Object.entries(DEFAULT_BACKGROUND_TRANSPARENCY).map(([theme, fallback]) => {
      const value = values?.[theme];
      return [theme, Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : fallback];
    }),
  );
}

/** 按当前壁纸来源选取整组透明度设置，保留内置与自定义壁纸各自的偏好。 */
export function selectBackgroundTransparency(config) {
  return config.defaultBackgroundEnabled
    ? config.defaultBackgroundTransparency
    : config.backgroundTransparency;
}

/** 背景总开关已开启，且选用内置壁纸或已配置自定义图片时返回真。 */
export function hasWorkspaceBackground(config) {
  return Boolean(config.backgroundEnabled && (config.defaultBackgroundEnabled || config.backgroundImage));
}

/** 选用内置壁纸时返回空串，避免额外读取自定义图片，其他情况返回保存的图片标识。 */
export function getCustomBackgroundId(config) {
  return config.defaultBackgroundEnabled ? '' : config.backgroundImage;
}

/** 仅在选用内置壁纸时返回当前主题的资源地址，其他情况返回 undefined。 */
export function getDefaultBackgroundUrl(config, theme) {
  if (!config.defaultBackgroundEnabled) return undefined;
  return theme === 'dark' ? darkWallpaper : lightWallpaper;
}
