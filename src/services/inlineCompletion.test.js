import { afterEach, expect, it, vi } from 'vitest';
import { sourceContext } from './inlineSuggestion';
import {
  completionQueue,
  completionUrl,
  completionBody,
  insertion,
  saveInlineAi,
  useInlineAi,
  readCompletionPreferences,
  completionPreferences,
} from './inlineCompletion';

const initial = useInlineAi.getState();
const example = {
  ...initial.config,
  enabled: true,
  model: 'test',
  endpoint: 'https://service.example/v1',
};
const context = { language: 'markdown', editor: 'milkdown', prefix: 'text', suffix: '' };

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await saveInlineAi(initial.config, '', true);
  useInlineAi.setState(initial, true);
  localStorage.removeItem('mokidown-inline-completion');
});

it('仅本地服务允许 HTTP，禁止查询密钥、伪造凭据标记与非布尔开关', () => {
  expect(completionUrl('http://localhost:11434/v1/')).toBe(
    'http://localhost:11434/v1/chat/completions',
  );
  expect(completionUrl('https://example.org/v1/chat/completions')).toBe(
    'https://example.org/v1/chat/completions',
  );
  for (const url of [
    'http://localhost.other/v1',
    'https://a:b@example.org',
    'https://example.org/?key=value',
  ])
    expect(() => completionUrl(url)).toThrow();
  for (const patch of [
    { enabled: 'yes' },
    { stored: true },
    { key: 'secret' },
    { enabled: true, model: 42 },
  ])
    expect(() => readCompletionPreferences(patch)).toThrow();
  expect(readCompletionPreferences({ delay: 2, context: 50000, tokens: 8000 })).toMatchObject({
    delay: 150,
    context: 12000,
    tokens: 1024,
  });
});

it('DeepSeek 官方接口的短补全关闭思考，不把专用参数传给其他服务', () => {
  for (const endpoint of ['https://api.deepseek.com', 'https://api.deepseek.com/v1/']) {
    const body = JSON.parse(
      completionBody({ ...example, endpoint, model: 'deepseek-flash' }, context),
    );
    expect(body).toMatchObject({
      thinking: { type: 'disabled' },
      model: 'deepseek-flash',
      max_tokens: 160,
    });
  }
  for (const endpoint of ['https://api.deepseek.com.example/v1', example.endpoint]) {
    expect(JSON.parse(completionBody({ ...example, endpoint }, context))).not.toHaveProperty(
      'thinking',
    );
  }
});

it('区分长度耗尽、过滤和只返回推理的响应，推理内容不会插入文档', () => {
  const message = { reasoning_content: 'private', content: '' };
  expect(() => insertion({ choices: [{ message, finish_reason: 'length' }] }, context)).toThrow(
    'tokenLimit',
  );
  expect(() =>
    insertion({ choices: [{ message, finish_reason: 'content_filter' }] }, context),
  ).toThrow('filtered');
  expect(() => insertion({ choices: [{ message }] }, context)).toThrow('reasoningOnly');
  expect(insertion({ choices: [{ message: { ...message, content: 'answer' } }] }, context)).toBe(
    'answer',
  );
});

it('空链接目录项自动触发时等待线索，手动请求只让模型提供该项缺失部分', async () => {
  const data = { ...context, prefix: '- [示例]\n- [指南]\n- ', suffix: '\n- 后续' };
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const queue = completionQueue();
  expect(await queue.suggest({ ...example, delay: 0 }, () => data)).toBe('');
  expect(fetch).not.toHaveBeenCalled();
  expect(JSON.parse(completionBody(example, data)).messages[0].content).toContain('link index');
});

it('只统一发给模型的 Markdown 行尾，保留原文中的字面量和代码文件行尾', () => {
  const data = { ...context, prefix: '写法 \x60\\r\\n\x60\r\n- ', suffix: '\r\n- 后续' };
  const messages = JSON.parse(completionBody(example, data)).messages;
  expect(JSON.parse(messages[1].content)).toMatchObject({
    prefix: '写法 \x60\\r\\n\x60\n- ',
    suffix: '\n- 后续',
  });
  const code = { ...data, language: 'javascript' };
  const payload = JSON.parse(completionBody(example, code)).messages[1].content;
  expect(JSON.parse(payload).prefix).toBe('写法 \x60\\r\\n\x60\r\n- ');
});

it('按预算截取光标两侧，去除长编码并保留 Markdown 围栏', () => {
  const result = JSON.parse(
    completionBody(
      { ...example, context: 512 },
      { ...context, prefix: 'x'.repeat(4096), suffix: ' y'.repeat(160) },
    ),
  );
  const data = JSON.parse(result.messages[1].content);
  expect(data.prefix).toBe('[…]');
  expect(data.suffix).toHaveLength(128);
  const source = '\x60\x60\x60js\nconst n=1\n\x60\x60\x60';
  const reply = { choices: [{ message: { content: source } }] };
  expect(insertion(reply, context)).toBe('\n\n' + source);
  expect(insertion(reply, { ...context, language: 'javascript' })).toBe('const n=1');
});

it('独立注释侧重下方实现，行尾注释侧重已有语句，额外信息仍留在编辑器内', () => {
  const data = {
    language: 'javascript',
    prefix: 'const n = 0;\n'.repeat(32) + '//',
    suffix: '\nconst tokens = parse(source);\n' + 'render(tokens);\n'.repeat(32),
    path: 'private-dir/example.js',
  };
  const { messages } = JSON.parse(completionBody({ ...example, context: 256 }, data));
  const payload = JSON.parse(messages[1].content);
  expect(messages[0].content).toContain('INSIDE a comment');
  expect(messages[0].content).toContain('next declaration');
  expect(messages[0].content).not.toContain('parse(source)');
  expect(JSON.stringify(messages)).not.toContain('private-dir');
  expect(payload.suffix.length).toBeGreaterThan(payload.prefix.length);
  expect(payload.suffix.length + payload.prefix.length).toBe(256);
  const end = { ...data, prefix: data.prefix.slice(0, -2) + 'flush(); // ' };
  const trailing = JSON.parse(completionBody({ ...example, context: 256 }, end)).messages;
  expect(trailing[0].content).toContain('preceding statement');
  expect(JSON.parse(trailing[1].content).prefix.length).toBeGreaterThan(payload.prefix.length);
});

it('把 Markdown 围栏内的注释和测试代码分开处理，拒绝把多行语句插进注释', () => {
  const js = sourceContext({
    ...context,
    prefix: '示例\n~~~js\n//',
    suffix: '\nit.each(inputs)(run)\n~~~\n正文',
  });
  /** 使用与服务响应一致的 JSON 结构验证最终插入值。 */
  const reply = (content) => insertion({ choices: [{ message: { content } }] }, js);
  expect(
    reply(
      'const { tokens } = highlighter.codeToTokens(source, { lang });\nconst html = render(tokens);',
    ),
  ).toBe('');
  expect(reply('// 核对每个输入的输出。')).toBe(' 核对每个输入的输出。');
  const testContext = { ...js, prefix: 'it.each(inputs)(run)\n' };
  const system = JSON.parse(completionBody(example, testContext)).messages[0].content;
  expect(system).toContain('current test');
  expect(system).not.toContain('INSIDE a comment');
  const normal = { ...js, prefix: 'if (name.test(value)) ', suffix: '' };
  expect(JSON.parse(completionBody(example, normal)).messages[0].content).toContain(
    'in-scope names',
  );
});

it('停用或仅手动时不读取文档，快速输入只取最后一份上下文', async () => {
  vi.useFakeTimers();
  const queue = completionQueue();
  const read = vi.fn(() => context);
  const fetch = vi.fn(async () => new Response(JSON.stringify({ choices: [{ text: 'ok' }] })));
  vi.stubGlobal('fetch', fetch);
  expect(await queue.suggest(initial.config, read, true)).toBe('');
  expect(await queue.suggest({ ...example, automatic: false }, read)).toBe('');
  const one = queue.suggest(example, read);
  const two = queue.suggest(example, read);
  expect(read).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(example.delay);
  expect(await one).toBe('');
  expect(await two).toBe('ok');
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledTimes(1);
});

it('修改接口地址不复用会话密钥，取消后忽略迟到结果', async () => {
  const queue = completionQueue();
  await saveInlineAi(example, 'private-key');
  expect(localStorage.getItem('mokidown-inline-completion')).not.toContain('private-key');
  expect(completionPreferences()).not.toHaveProperty('stored');
  const pending = Promise.withResolvers();
  const fetch = vi.fn(() => pending.promise);
  vi.stubGlobal('fetch', fetch);
  const first = queue.suggest(example, () => context, true);
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer private-key');
  queue.cancel();
  pending.resolve(new Response(JSON.stringify({ choices: [{ text: 'late' }] })));
  expect(await first).toBe('');
  await saveInlineAi({ ...example, endpoint: 'https://other.example/v1' });
  fetch.mockResolvedValue(new Response(JSON.stringify({ choices: [{ text: 'new' }] })));
  expect(await queue.suggest(useInlineAi.getState().config, () => context, true)).toBe('new');
  expect(fetch.mock.calls[1][1].headers).not.toHaveProperty('Authorization');
});

it('选中的插件不可用时禁止回退到网络服务', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const text = await completionQueue().suggest(
    { ...example, provider: 'unavailable:suggest' },
    () => context,
    true,
  );
  expect(text).toBe('');
  expect(fetch).not.toHaveBeenCalled();
});
