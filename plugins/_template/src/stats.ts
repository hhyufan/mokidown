import { service } from '@mokidown/sdk';

// 每次启用插件时创建一个实例，状态栏与预览使用同一套统计规则。
export const stats = service('stats', ({ api }) => ({
  count: (source: string) => Array.from(source.replace(/\s/g, '')).length,
  copy: (value: number) => api.clipboard.writeText(String(value)),
}));
