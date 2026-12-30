import { afterEach, expect, it, vi } from 'vitest';
import { afterPaint } from './readerOpening';
import { waitForReaderContent } from './readerContentReady';

vi.mock('./readerOpening', () => ({ afterPaint: vi.fn().mockResolvedValue(undefined) }));
const originalFonts = Object.getOwnPropertyDescriptor(document, 'fonts');
afterEach(() => {
  document.body.replaceChildren();
  if (originalFonts) Object.defineProperty(document, 'fonts', originalFonts);
  else delete document.fonts;
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

it('waits for asynchronous Markdown nodes and image decoding before signaling readiness', async () => {
  const root = document.createElement('article');
  root.innerHTML = '<div data-reader-pending></div><img alt="" />';
  document.body.append(root);
  let decoded;
  root.querySelector('img').decode = vi.fn(() => new Promise((resolve) => { decoded = resolve; }));
  let ready = false;
  const task = waitForReaderContent(root).then(() => { ready = true; });
  await Promise.resolve();
  expect(ready).toBe(false);
  expect(afterPaint).not.toHaveBeenCalled();
  root.firstChild.removeAttribute('data-reader-pending');
  await vi.waitFor(() => expect(root.querySelector('img').decode).toHaveBeenCalled());
  expect(ready).toBe(false);
  decoded();
  await task;
  expect(afterPaint).toHaveBeenCalledTimes(1);
  expect(ready).toBe(true);
});

it('does not wait for lazy media outside the visible document', async () => {
  const root = document.createElement('article');
  root.innerHTML = '<div data-reader-pending></div>';
  /** 限定阅读器首屏的可见范围。 */
  root.getBoundingClientRect = () => ({ top: 0, bottom: 720 });
  /** 设置首个内容块的排版边界。 */
  root.firstChild.getBoundingClientRect = () => ({ top: 1000, bottom: 1200 });
  await waitForReaderContent(root);
  expect(afterPaint).toHaveBeenCalledTimes(1);
});

it('allows readable content to appear when an asset never finishes', async () => {
  const root = document.createElement('article');
  root.innerHTML = '<div data-reader-pending></div>';
  await waitForReaderContent(root, undefined, 10);
  expect(afterPaint).toHaveBeenCalledTimes(1);
});

it('does not signal readiness for a disposed renderer', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(waitForReaderContent(document.createElement('article'), controller.signal))
    .rejects.toMatchObject({ name: 'AbortError' });
  expect(afterPaint).not.toHaveBeenCalled();
});

for (const stage of ['节点', '图片', '字体']) {
  it.each(['取消', '超时'])(`%s时立即退出${stage}等待，释放监听且不再推进资源加载`, async (exit) => {
    vi.useFakeTimers();
    const root = document.createElement('article');
    const image = root.appendChild(document.createElement('img'));
    if (stage === '节点') image.setAttribute('data-reader-pending', '');
    let finish;
    const blocked = new Promise((resolve) => { finish = resolve; });
    image.decode = vi.fn(() => stage === '图片' ? blocked : Promise.resolve());
    const fonts = vi.fn(() => blocked);
    Object.defineProperty(document, 'fonts', {
      configurable: true,
      value: Object.defineProperty({}, 'ready', { get: fonts }),
    });
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    const controller = new AbortController();
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const result = vi.fn();
    const task = waitForReaderContent(root, controller.signal, 10).then(result, result);
    await vi.advanceTimersByTimeAsync(0);
    expect(result).not.toHaveBeenCalled();
    expect(image.decode).toHaveBeenCalledTimes(stage === '节点' ? 0 : 1);
    expect(fonts).toHaveBeenCalledTimes(stage === '字体' ? 1 : 0);

    if (exit === '取消') controller.abort();
    await vi.advanceTimersByTimeAsync(exit === '取消' ? 0 : 10);
    expect(result).toHaveBeenCalledWith(controller.signal.reason);
    expect(afterPaint).toHaveBeenCalledTimes(exit === '取消' ? 0 : 1);
    if (stage === '节点') expect(disconnect).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    expect(vi.getTimerCount()).toBe(0);

    finish();
    image.removeAttribute('data-reader-pending');
    await vi.advanceTimersByTimeAsync(0);
    await task;
    expect(image.decode).toHaveBeenCalledTimes(stage === '节点' ? 0 : 1);
    expect(fonts).toHaveBeenCalledTimes(stage === '字体' ? 1 : 0);
  });
}

it('每轮可见性检查只测量一次视口，节点就绪后使用更新的布局', async () => {
  const root = document.createElement('article');
  root.innerHTML = '<div data-reader-pending></div><img><img><img loading="lazy">';
  const viewport = vi.spyOn(root, 'getBoundingClientRect')
    .mockReturnValueOnce({ top: 0, bottom: 100 })
    .mockReturnValue({ top: 0, bottom: 200 });
  const images = [...root.querySelectorAll('img')];
  for (const [index, image] of images.entries()) {
    /** 指定图片相对于首屏的可见位置。 */
    image.getBoundingClientRect = () => ({ top: 150 + index * 50, bottom: 300 });
    image.decode = vi.fn(async () => {});
  }
  const task = waitForReaderContent(root);
  root.firstChild.removeAttribute('data-reader-pending');
  await task;
  expect(viewport).toHaveBeenCalledTimes(2);
  expect(images.map((image) => image.decode.mock.calls.length)).toEqual([1, 1, 0]);
  expect(images[2]).toHaveAttribute('loading', 'lazy');
});

it('隐藏阅读器资源超时后仍同步布局，无需等待后台动画帧', async () => {
  vi.useFakeTimers();
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
  const root = document.createElement('article');
  root.innerHTML = '<div data-reader-pending></div>';
  const layout = vi.spyOn(root, 'getBoundingClientRect');
  const task = waitForReaderContent(root, undefined, 10);
  layout.mockClear();
  await vi.advanceTimersByTimeAsync(10);
  await task;
  expect(layout).toHaveBeenCalledOnce();
  expect(afterPaint).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
