// 两种 SVG 渲染路径共享形状、线宽和颜色预设，笔触、排线与字形由各引擎绘制。
const profiles = {
  crisp: {
    radius: 6, stroke: 1.25, weight: 600, grid: '3 4', fill: .1,
    light: 'fafcff 202e43 375fc1 007b76 955029 8447a4 b44367',
    dark: '1c2637 e0e9fa 94b4f4 6fcfc3 edb382 c8a1e4 e599af',
  },
  'look:tufte': {
    radius: 0, stroke: .95, weight: 500, grid: '1 6', fill: .025, open: true, serif: true,
    light: 'fbf8f2 342f2a 923932 435f64 756341 65547a 455332',
    dark: '282624 e6ddd2 df978b 97bbbd cab289 b9a7cc adb888',
  },
  'publication-figure': {
    radius: 2, stroke: 1.25, weight: 600, grid: '4 3', fill: .075, serif: true,
    light: 'fffdf7 232d44 2f558b 934526 226b6c 654884 855e18',
    dark: '212737 e5e6ee 99b9e2 e1a38a 80c4bd c2a7e5 dabe83',
  },
  'accessible-high-contrast': {
    radius: 2, stroke: 2.4, weight: 700, grid: '6 4', fill: 0,
    light: 'ffffff 111111 003a98 8b2300 005838 5e1987 713155',
    dark: '111722 ffffff a9d8ff ffd378 8debc7 e1bcff ffadc5',
  },
  excalidraw: {
    radius: 8, stroke: 1.7, weight: 600, grid: '5 5', fill: .085, sketch: true,
    light: 'fdfdfb 25282f 3158bb a83e45 23735e 8c4e18 76499d',
    dark: '222635 e1e6f1 96b4ff ee989b 80ceb0 e4b17d c6a6e5',
  },
  'hand-drawn': {
    radius: 5, stroke: 1.55, weight: 600, grid: '2 5', fill: .085, sketch: true,
    light: 'faf7ee 35302c 365b83 965247 406a4a 7a5080 845c27',
    dark: '282724 e9e3d7 9fc2e0 e19c89 a4c99a c8abda dcb483',
  },
  'pen-and-ink': {
    radius: 1, stroke: 1.15, weight: 600, grid: '2 3', fill: .035, serif: true, sketch: true,
    light: 'f9f7ef 262625 3e444b 784436 385d55 675736 5f4a63',
    dark: '272727 e5e1d8 c9d1d8 d4a697 9dbcb2 cdb993 b9a3be',
  },
  freehand: {
    radius: 11, stroke: 2, weight: 650, grid: '1 5', fill: .11, sketch: true,
    light: 'fffbf7 352f3e 674294 087368 b04453 80542a 355d8b',
    dark: '2c2636 eae0f0 c7a5ed 81cdbf ed9ea8 e5b484 97bbe5',
  },
  watercolor: {
    radius: 10, stroke: 1, weight: 500, grid: '2 6', fill: .155, sketch: true,
    light: 'fcf9f4 383837 386966 995263 596299 895a33 705284',
    dark: '232e30 e2e6dd 94cbbd e1a1b3 abb8e1 d8b290 c8a8cc',
  },
  chalkboard: {
    radius: 4, stroke: 1.75, weight: 600, grid: '6 5', fill: .06, sketch: true,
    light: 'f1f6ed 213d35 28624e 8e4b23 325a8c 8f4159 675083',
    dark: '18322e e4ecdd e3cc8c 8eccbf a0bee2 e0a7a3 bcaad6',
  },
  risograph: {
    radius: 0, stroke: 1.65, weight: 700, grid: '1 4', fill: .12, sketch: true,
    light: 'fff7ed 332845 a4384b 304da5 107268 754589 94532b',
    dark: '2b2434 f1e3de ee9398 a8b5fa 86caba d5a1d8 e8ad7d',
  },
  'patent-drawing': {
    radius: 0, stroke: 1.1, weight: 500, grid: '8 3 1 3', fill: .02, technical: true, sketch: true,
    light: 'fdfcf8 26292d 31373d 4a565e 645044 415756 6d5360',
    dark: '232629 e3e5e4 d0d6da a1b3c3 c5ac95 9abbb8 c6a2b4',
  },
  'architectural-plan': {
    radius: 0, stroke: 1.35, weight: 500, grid: '8 3 2 3', fill: .065, technical: true,
    light: 'f4f9fa 193752 20658c 176f71 854c30 594f82 495f37',
    dark: '182c43 d6e6f2 91bfe0 79cbc6 e0aa8b b2b2df b4c493',
  },
  'ops-schematic': {
    radius: 3, stroke: 1.55, weight: 600, grid: '2 2', fill: .075, technical: true,
    light: 'f6faf9 193638 006b65 325f9e 94472c 734a8b 9f3f61',
    dark: '192c31 d8e9e7 85cfc4 98b8ef dfac87 c2a6dc d994b4',
  },
  'status-dashboard': {
    radius: 8, stroke: 1.4, weight: 650, grid: '3 5', fill: .13,
    light: 'f3f7fa 193047 00766b 3b5eaa 9a5419 9e3c59 6446a0',
    dark: '101e2e e0ebf5 6bd0bd 92b5f2 e2b17d e999ac c3a7e5',
  },
};

/**
 * 读取当前明暗模式的绘图参数。色表前两项固定为纸色和文字色，其余依次作为系列色。
 * @param {string} style 绘图风格标识。
 * @param {boolean} dark 是否使用深色方案。
 * @returns {Object|null} 展开颜色的预设副本。MokiDown 自有配色或未登记的风格返回 null。
 */
export function drawingPreset(style, dark) {
  const profile = profiles[style];
  if (!profile) return null;
  const [bg, fg, ...series] = profile[dark ? 'dark' : 'light'].split(' ').map(hex => '#' + hex);
  return { ...profile, bg, fg, series };
}
