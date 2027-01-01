import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createMarkdownAnalysisClient } from './markdownAnalysis';

let worker, createWorker, client;
beforeEach(() => {
  vi.useFakeTimers();
  worker = { postMessage: vi.fn(), terminate: vi.fn() };
  createWorker = vi.fn(() => worker);
  client = createMarkdownAnalysisClient(createWorker, 1000);
});
afterEach(() => {
  client.dispose();
  vi.useRealTimers();
});
/** 向挂起的 Markdown 分析任务交付测试结果。 */
const finish = (result) =>
  worker.onmessage({ data: { id: worker.postMessage.mock.calls.at(-1)[0].id, result } });

it('只有活动富文本请求行列，已有的长文预览计划不重复分析', async () => {
  const full = client.analyze('a', '第一行');
  expect(worker.postMessage.mock.calls[0][0]).not.toHaveProperty('withCursor');
  finish({ preview: [{ line: 1, from: 0, to: 3 }] });
  expect(client.analyze('a', '第一行', undefined, undefined, true)).toBe(full);
  const mixed = client.analyze('b', '> 引用');
  finish({ preview: null });
  const cursor = client.analyze('b', '> 引用', undefined, undefined, true);
  expect(cursor).not.toBe(mixed);
  expect(worker.postMessage.mock.calls[2][0]).toMatchObject({
    withCursor: true,
    indentOnly: false,
  });
  finish({ cursorSpans: [{ kind: 'paragraph', start: 1, end: 1, offsets: [1, 3, 2] }] });
  expect(client.analyze('b', '> 引用')).toBe(cursor);
  expect(client.analyze('b', '> 引用', undefined, undefined, true)).toBe(cursor);
  expect(worker.postMessage).toHaveBeenCalledTimes(3);
  await Promise.all([full, mixed, cursor]);
});

it('同一版本排队时合并对光标位置的需求，切换标签取消订阅不影响大纲', async () => {
  const first = client.analyze('a', '暂时占用线程');
  const overview = client.analyze('b', '> 待处理');
  const controller = new AbortController();
  const cursor = client.analyze('b', '> 待处理', undefined, controller.signal, true);
  controller.abort();
  expect(await cursor).toBeNull();
  finish({});
  expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ withCursor: true });
  finish({ outline: ['新大纲'], cursorSpans: [] });
  expect((await overview).outline).toEqual(['新大纲']);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  await first;
});

it('局部编辑仅发送变化的一段，改成标题时再提交完整内容，缓存使用新版本', async () => {
  const preview = [
    { line: 1, level: 0, from: 0, to: 2 },
    { line: 3, level: 0, from: 4, to: 6 },
  ];
  const full = client.analyze('a', '首段\n\n次段');
  finish({ preview, folds: [], outline: [], indentFolds: [] });
  const first = await full;
  const next = client.analyze('a', '首段\n\n第二段');
  const request = worker.postMessage.mock.calls.at(-1)[0];
  expect(request).not.toHaveProperty('content');
  expect(request.text).toBe('第二段');
  const paragraph = { ...preview[1], to: 7 };
  worker.onmessage({ data: { id: request.id, paragraph } });
  const edited = await next;
  expect(edited.preview).toEqual([preview[0], paragraph]);
  expect(edited.outline).toBe(first.outline);
  expect(edited.folds).toBe(first.folds);
  expect(edited.footnotes).toBe('首段\n\n第二段');
  const content = '首段\n\n# 第二段';
  const changed = client.analyze('a', content);
  const { id } = worker.postMessage.mock.calls.at(-1)[0];
  worker.onmessage({ data: { id, paragraph: null } });
  expect(worker.postMessage.mock.calls.at(-1)[0]).toMatchObject({ id, content, indentOnly: false });
  finish({ outline: ['第二段'] });
  expect((await changed).outline).toEqual(['第二段']);
  expect(client.analyze('a', content)).toBe(changed);
});

it('折叠、大纲和预览复用同一份原文，后台无需再传回完整字符串', async () => {
  const source = '# 标题\n\n正文';
  const first = client.analyze('tab', source);
  const second = client.analyze('tab', source);
  const folds = [{ start: 1, end: 3, kind: 'heading' }];
  finish({ folds, outline: [] });
  expect(second).toBe(first);
  expect(await first).toEqual({ folds, outline: [], footnotes: source });
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it('大纲和预览共享正在处理的请求及已完成的结果', async () => {
  const first = client.analyze('a', 'large source');
  expect(client.analyze('a', 'large source')).toBe(first);
  finish({ footnotes: 'processed', outline: [] });
  expect(await first).toEqual({ footnotes: 'processed', outline: [] });
  expect(client.analyze('a', 'large source')).toBe(first);
  const next = client.analyze('a', 'changed source');
  finish({ footnotes: 'changed', outline: [] });
  await next;
  expect(createWorker).toHaveBeenCalledTimes(1);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
});

it('同一版本只改变制表宽度时，保留在途的结构分析，随后仅重算缩进', async () => {
  const content = '  项目\n\t子项';
  const first = client.analyze('a', content, 2);
  const outline = client.analyze('a', content);
  expect(outline).toBe(first);
  const wider = client.analyze('a', content, 4);
  expect(worker.postMessage).toHaveBeenCalledOnce();
  const structure = { outline: ['项目'], folds: [], preview: null };
  finish({ ...structure, indentFolds: [] });
  expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ tabSize: 4, indentOnly: true });
  const indentFolds = [{ start: 1, end: 2 }];
  finish({ indentFolds });
  expect(await first).toEqual({ ...structure, footnotes: content, indentFolds: [] });
  expect(await wider).toEqual({ ...structure, footnotes: content, indentFolds });
  expect(client.analyze('a', content)).toBe(wider);
  expect(client.analyze('a', content, 4)).toBe(wider);
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
});

it('其他标签占用线程时，折叠请求可为排队中的预览直接指定模型宽度', async () => {
  const busy = client.analyze('busy', '其他文档');
  const preview = client.analyze('doc', '内容');
  expect(client.analyze('doc', '内容', 8)).toBe(preview);
  finish({});
  expect(worker.postMessage.mock.calls[1][0]).toMatchObject({ tabSize: 8, indentOnly: false });
  finish({ indentFolds: [] });
  await busy;
  expect(await preview).toEqual({ footnotes: '内容', indentFolds: [] });
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
});

it('排队版本仍有大纲或不可取消的调用者等待时，移除预览不会取消共享请求', async () => {
  const busy = client.analyze('a', 'A');
  const preview = new AbortController();
  const outline = new AbortController();
  const remove = vi.spyOn(outline.signal, 'removeEventListener');
  const left = client.analyze('b', 'B', undefined, preview.signal);
  const retained = client.analyze('b', 'B', undefined, outline.signal);
  const other = client.analyze('c', 'C', 4, preview.signal);
  const permanent = client.analyze('c', 'C');
  preview.abort();
  expect(await left).toBeNull();
  expect(await other).toBeNull();
  finish({});
  finish({ outline: ['B'] });
  expect(await retained).toEqual({ footnotes: 'B', outline: ['B'] });
  expect(remove).toHaveBeenCalledOnce();
  finish({});
  expect(await permanent).toEqual({ footnotes: 'C' });
  expect(await busy).toEqual({ footnotes: 'A' });
  expect(worker.postMessage.mock.calls.map(([job]) => job.content)).toEqual(['A', 'B', 'C']);
  expect(createWorker).toHaveBeenCalledOnce();
});

it('取消最后一个排队视图后保留原缓存，迟到或已取消的请求不能干扰新版本', async () => {
  const cached = client.analyze('doc', '原文', 2);
  finish({});
  const busy = client.analyze('busy', '占用线程');
  const first = new AbortController();
  const second = new AbortController();
  const preview = client.analyze('doc', '编辑中', undefined, first.signal);
  const folding = client.analyze('doc', '编辑中', 4, second.signal);
  first.abort();
  second.abort();
  expect(await preview).toBeNull();
  expect(await folding).toBeNull();
  expect(client.analyze('doc', '原文', 2)).toBe(cached);

  const old = new AbortController();
  const outdated = client.analyze('doc', '中间版本', 4, old.signal);
  const latest = client.analyze('doc', '原文', 4);
  old.abort();
  expect(await outdated).toBeNull();
  expect(await client.analyze('doc', '中间版本', 4, old.signal)).toBeNull();
  finish({});
  expect(worker.postMessage.mock.calls[2][0]).toMatchObject({
    content: '原文',
    tabSize: 4,
    indentOnly: true,
  });
  finish({});
  expect(await latest).toEqual({ footnotes: '原文' });
  await busy;
});

it('后台线程出错时主动解除活动和排队的信号监听', async () => {
  const view = new AbortController();
  const remove = vi.spyOn(view.signal, 'removeEventListener');
  const active = client.analyze('a', 'A', undefined, view.signal);
  const queued = client.analyze('b', 'B', undefined, view.signal);
  worker.onerror({ message: 'crashed' });
  await expect(active).rejects.toThrow('crashed');
  await expect(queued).rejects.toThrow('crashed');
  expect(remove).toHaveBeenCalledTimes(2);
});

it('合并排队版本，活动任务结束时不能交付已被取代的结果', async () => {
  const old = client.analyze('a', 'old');
  const skipped = client.analyze('a', 'intermediate');
  const latest = client.analyze('a', 'latest');
  expect(await skipped).toBeNull();
  expect(worker.postMessage).toHaveBeenCalledTimes(1);
  finish({ footnotes: 'old' });
  expect(await old).toBeNull();
  expect(worker.postMessage).toHaveBeenCalledTimes(2);
  expect(worker.postMessage.mock.calls[1][0].content).toBe('latest');
  finish({ footnotes: 'latest' });
  expect(await latest).toEqual({ footnotes: 'latest' });
});

it('文档结果互相隔离，空闲后只释放线程', async () => {
  const first = client.analyze('a', 'one');
  const second = client.analyze('b', 'two');
  finish({ footnotes: 'one' });
  expect(await first).toEqual({ footnotes: 'one' });
  finish({ footnotes: 'two' });
  await second;
  vi.advanceTimersByTime(1000);
  expect(worker.terminate).toHaveBeenCalledOnce();
  expect(await client.analyze('b', 'two')).toEqual({ footnotes: 'two' });
  expect(createWorker).toHaveBeenCalledOnce();
});

it('线程崩溃时通知调用者，后续任务可重新启动线程', async () => {
  const pending = client.analyze('a', 'one');
  const assertion = expect(pending).rejects.toThrow('crashed');
  worker.onerror({ message: 'crashed' });
  await assertion;
  const next = client.analyze('a', 'one');
  finish({ footnotes: 'recovered' });
  expect(await next).toEqual({ footnotes: 'recovered' });
  expect(createWorker).toHaveBeenCalledTimes(2);
});

it('连续输入后立即撤销，复用仍在运行的原版本', async () => {
  const original = client.analyze('a', '第一版');
  const edited = client.analyze('a', '第二版');
  expect(client.analyze('a', '第一版')).toBe(original);
  finish({ outline: [] });
  expect(await edited).toBeNull();
  expect((await original).footnotes).toBe('第一版');
  expect(worker.postMessage).toHaveBeenCalledOnce();
});

it('同一标签关闭后取消当前和排队版本，迟到的消息不能写入新任务', async () => {
  const first = client.analyze('a', '旧内容');
  const queued = client.analyze('a', '新内容');
  const another = client.analyze('b', '其他标签');
  const late = worker.onmessage;
  const originalId = worker.postMessage.mock.calls[0][0].id;
  client.release('a');
  expect(await first).toBeNull();
  expect(await queued).toBeNull();
  expect(worker.terminate).toHaveBeenCalledOnce();
  late({ data: { id: originalId, result: { outline: ['过期'] } } });
  finish({ outline: ['有效'] });
  expect((await another).outline).toEqual(['有效']);
  client.release('b');
  const reopened = client.analyze('b', '其他标签');
  expect(reopened).not.toBe(another);
  finish({});
  await reopened;
});

it('缓存按最近使用顺序和字符预算淘汰，超过预算的原文仍正常交付', async () => {
  client = createMarkdownAnalysisClient(createWorker, 1000, 6);
  const first = client.analyze('a', 'aaa');
  finish({});
  const second = client.analyze('b', 'bbb');
  finish({});
  expect(client.analyze('a', 'aaa')).toBe(first);
  const third = client.analyze('c', 'c');
  finish({});
  expect(client.analyze('a', 'aaa')).toBe(first);
  const reloaded = client.analyze('b', 'bbb');
  expect(reloaded).not.toBe(second);
  finish({});
  const large = client.analyze('d', '4444444');
  finish({});
  expect((await large).footnotes).toBe('4444444');
  const repeat = client.analyze('d', '4444444');
  expect(repeat).not.toBe(large);
  finish({});
  await Promise.all([first, second, third, reloaded, repeat]);
});

it('并发打开的文档数超过缓存容量时，保留全部在途请求', async () => {
  const tasks = Array.from({ length: 6 }, (_, i) => client.analyze(String(i), String(i)));
  for (let i = 0; i < tasks.length; i++) finish({});
  expect((await Promise.all(tasks)).map((result) => result.footnotes)).toEqual([
    '0',
    '1',
    '2',
    '3',
    '4',
    '5',
  ]);
});
