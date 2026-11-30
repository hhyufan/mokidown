import lightWallpaper from '@/assets/backgrounds/mokidown-light.webp?no-inline';
import darkWallpaper from '@/assets/backgrounds/mokidown-dark.webp?no-inline';

export const DEFAULT_BACKGROUND_TRANSPARENCY = Object.freeze({ dark: 40, light: 40 });

export function normalizeDefaultBackgroundTransparency(values) {
  return Object.fromEntries(
    Object.entries(DEFAULT_BACKGROUND_TRANSPARENCY).map(([theme, fallback]) => {
      const value = values?.[theme];
      return [theme, Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : fallback];
    }),
  );
}

export function selectBackgroundTransparency(config) {
  return config.defaultBackgroundEnabled
    ? config.defaultBackgroundTransparency
    : config.backgroundTransparency;
}

export function hasWorkspaceBackground(config) {
  return Boolean(config.backgroundEnabled && (config.defaultBackgroundEnabled || config.backgroundImage));
}

export function getCustomBackgroundId(config) {
  return config.defaultBackgroundEnabled ? '' : config.backgroundImage;
}

export function getDefaultBackgroundUrl(config, theme) {
  if (!config.defaultBackgroundEnabled) return undefined;
  return theme === 'dark' ? darkWallpaper : lightWallpaper;
}
