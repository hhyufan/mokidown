import { expect } from '@playwright/test';

/** 核对底线位于文字外侧、按文字宽度伸缩且不拦截点击。 */
export async function expectLinkLine(locator, expanded) {
  await expect.poll(() => locator.evaluate((element, open) => {
    const line = getComputedStyle(element, '::before');
    const target = open ? element.getBoundingClientRect().width : 0;
    return line.bottom === '-2px' && line.height === '1px' && line.pointerEvents === 'none'
      && Math.abs(parseFloat(line.width) - target) < 1;
  }, expanded)).toBe(true);
}
