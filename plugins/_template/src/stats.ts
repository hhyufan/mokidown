import { service } from '@mokidown/sdk';

// 每次启用插件时创建一个实例，状态栏与预览使用同一套统计规则。
export const stats = service('stats', ({ api }) => ({
  /** 统计当前文档的字符数。 */
  count: (source: string) => Array.from(source.replace(/\s/g, '')).length,
  /** 将文档统计结果复制到剪贴板。 */
  copy: (value: number) => api.clipboard.writeText(String(value)),
}));
