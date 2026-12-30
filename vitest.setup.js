import '@testing-library/jest-dom/vitest';

// jsdom 不支持滚动条伪元素。只给弹窗锁定滚动时的探测返回空尺寸，
// 不影响普通样式读取和其他伪元素的报错。真实滚动条尺寸由浏览器回归验证。
const browser = globalThis.window;
if (browser && /jsdom/i.test(browser.navigator.userAgent)) {
  const computedStyle = browser.getComputedStyle.bind(browser);
  const readStyle = (element, pseudo) =>
    pseudo === '::-webkit-scrollbar' ? { width: '', height: '' } : computedStyle(element, pseudo);
  browser.getComputedStyle = globalThis.getComputedStyle = readStyle;
}

// jsdom 没有 ResizeObserver；组件里的尺寸监听需要它。
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
