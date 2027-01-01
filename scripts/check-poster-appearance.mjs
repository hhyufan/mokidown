import assert from 'node:assert/strict';

/** 用实际绘制的 sRGB 值比较颜色，避免 color-mix 和 rgb 的字符串差异。 */
export async function checkWorkspaceSurface(locator, theme) {
  const colors = await locator.evaluate((el) => {
    const ctx = document.createElement('canvas').getContext('2d');
    /** 将主题变量与计算后的背景色转成相同的像素格式。 */
    function rgba(color) {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data];
    }
    const style = getComputedStyle(el);
    return {
      actual: rgba(style.backgroundColor),
      workspace: rgba(style.getPropertyValue('--moki-workspace-surface')),
      tab:
        el.querySelector('.tabbar') &&
        rgba(getComputedStyle(el.querySelector('.tabbar')).backgroundColor),
    };
  });
  assert.deepEqual(colors.actual, colors.workspace);
  const [red, green, blue, alpha] = colors.actual;
  assert.equal(alpha, 255);
  assert.ok(
    theme === 'dark' ? blue > red && blue < 100 : red > green && red > 220,
    theme + ' ' + colors.actual,
  );
  if (colors.tab) assert.equal(colors.tab[3], 0, 'The tab strip must reveal the workspace');
}

/** 候选与正文中的关键字同色，降低不透明度时也应保留不同词类的颜色。 */
export async function checkGhost(suggestion) {
  const state = await suggestion.evaluate((el) => {
    const ghost = el.querySelector('.wf-ghost');
    const tokens = [...el.querySelectorAll('.wf-token')];
    /** 取目标词最终显示的语法色，兼顾主题和选择器优先级。 */
    const ink = (text) =>
      getComputedStyle(tokens.find((token) => token.textContent === text)).color;
    return {
      count: el.querySelectorAll('.wf-ghost').length,
      opacity: getComputedStyle(ghost).opacity,
      filter: getComputedStyle(ghost).filter,
      keyword: ink('for'),
      normalKeyword: ink('return'),
      identifier: ink('item'),
    };
  });
  assert.equal(state.count, 3);
  assert.equal(state.opacity, '0.68');
  assert.equal(state.filter, 'saturate(0.86)');
  assert.equal(state.keyword, state.normalKeyword);
  assert.notEqual(state.keyword, state.identifier);
}
