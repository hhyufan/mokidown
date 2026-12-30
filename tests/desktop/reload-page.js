import { Channel, invoke } from '@tauri-apps/api/core';
import { getCurrentWindow, Window } from '@tauri-apps/api/window';

// 仅在独立的桌面测试进程中运行。用本地测试页和虚拟文档跨窗口交接，不打开磁盘文档。
/** 按步骤运行桌面刷新场景并报告进度。 */
async function step(name, detail = '') {
  const response = await fetch('/step/' + name, { method: 'POST', body: detail });
  if (!response.ok) throw new Error(name);
}

/** 从独立阅读器切回主编辑器。 */
async function returnFromReader() {
  const document = await invoke('reader_current_document');
  if (document?.id !== 'reload-test') return;
  await invoke('reader_present', { focus: false });
  await step('reader');
  // 等原有主窗口确实销毁后再返回，否则只能覆盖复用窗口的分支。
  while (await Window.getByLabel('main')) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  await invoke('reader_return_to_editor');
}

/** 切换到预览模式并等待正文出现。 */
async function showPreview() {
  const id = crypto.randomUUID();
  const bounds = { x: 40, y: 90, width: 600, height: 350, visible: true };
  const events = new Channel();
  const { promise, resolve, reject } = Promise.withResolvers();
  /** 处理测试控制端发来的页面事件。 */
  events.onmessage = (event) => {
    if (event.type === 'contentReady') resolve();
    if (event.type === 'error' || (event.type === 'navigation' && !event.success)) {
      reject(new Error(event.message || '本地网页加载失败'));
    }
  };
  await invoke('native_web_preview_open', {
    id,
    bounds,
    events,
    revision: 1,
    appearance: null,
    url: new URL('/sample', location.origin).href,
  });
  await promise;
  await invoke('native_web_preview_layout', { id, bounds, activation: 1, appearance: null });
  return id;
}

/** 按顺序执行桌面刷新和视图恢复校验。 */
async function run() {
  const query = new URLSearchParams(location.search);
  if (query.has('reader')) return returnFromReader();
  await invoke('main_window_ready', { dark: false });
  if (!query.has('editor')) {
    await invoke('open_reader_window', {
      document: { id: 'reload-test', path: '', name: 'test.md', content: '# Test', modified: true },
    });
    await step('await-reader');
    return getCurrentWindow().destroy();
  }
  if (!sessionStorage.getItem('reload-test')) {
    const documents = await invoke('reader_editor_handover');
    if (documents.length !== 1 || documents[0].id !== 'reload-test')
      throw new Error('文档交接失败');
    await step('initial');
    await showPreview();
    await step('visible');
    sessionStorage.setItem('reload-test', '1');
    // 不安装前端 pagehide 和卸载处理，模拟销毁文档时清理消息丢失。
    location.reload();
    return;
  }
  await step('reloaded');
  const id = await showPreview();
  await step('reopened');
  await invoke('native_web_preview_close', { id });
  await step('closed');
}

run().catch((error) => step('error', String(error)));
