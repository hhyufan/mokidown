// 语言插件只选择语法色名。编辑器与组件文档都从这里取当前主题的前景。
const ink = {
  indigo: ['4F46E5', '818CF8'],
  teal: ['0F766E', '2DD4BF'],
  red: ['DC2626', 'F87171'],
  sky: ['0369A1', '38BDF8'],
  violet: ['7C3AED', 'C084FC'],
  iris: ['4338CA', 'A5B4FC'],
  cyan: ['0284C7', '38BDF8'],
  blue: ['1D4ED8', '60A5FA'],
  amber: ['B45309', 'FBBF24'],
  pink: ['BE185D', 'F472B6'],
  gold: ['B45309', 'F59E0B'],
  brown: ['92400E', 'FDE68A'],
  rose: ['B91C1C', 'FCA5A5'],
  yellow: ['D97706', 'FBBF24'],
  ochre: ['B45309', 'FCD34D'],
  purple: ['9333EA', 'E879F9'],
  emerald: ['059669', '34D399'],
  slate: ['64748B', '94A3B8'],
  lavender: ['6366F1', '818CF8'],
  gray: ['334155', 'CBD5E1'],
  green: ['15803D', '4ADE80'],
  orange: ['C2410C', 'FB923C'],
};

/** 从当前宿主的语法色板选择颜色，未知角色允许调用方退回显式配置。 */
export function syntaxForeground(role, dark) {
  return typeof role === 'string' && Object.hasOwn(ink, role) ? ink[role][dark ? 1 : 0] : undefined;
}
