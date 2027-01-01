import { afterEach, expect, it, vi } from 'vitest';
import i18n from '@/i18n';
import { hoverSymbol, resolveSymbolHover } from './lspSymbolHover';
import { localizedHover, localizedSignature, lspLocale } from './lspLocalization';

const language = i18n.language;
afterEach(() => i18n.changeLanguage(language));

/** 为引用处构造仅提供定义位置的服务，不依赖本机安装的编译器。 */
function reference(lines, line = 1) {
  const target = {
    targetUri: 'file:///project/tools.src',
    targetSelectionRange: { start: { line, character: 4 } },
  };
  return {
    document: { uri: 'file:///project/main.src', rootUri: 'file:///project' },
    symbol: {
      name: 'increment',
      position: { line: 3, character: 5 },
      call: { line: 3, character: 15 },
    },
    /** 默认保持原始请求有效。 */
    stale: () => false,
    query: vi.fn(async (method) => (method === 'definition' ? [target] : null)),
    excerpt: vi.fn(async () => lines),
  };
}

it.each([
  [
    'rust',
    '/// 递增',
    'pub fn increment(n: i32) -> i32 { n + 1 }',
    'pub fn increment(n: i32) -> i32',
  ],
  [
    'java',
    '/** 递增 */',
    'public int increment(int n) { return n+1; }',
    'public int increment(int n)',
  ],
  [
    'kotlin',
    '/** 递增 */',
    'fun increment(n: Int): Int { return n+1 }',
    'fun increment(n: Int): Int',
  ],
  [
    'csharp',
    '/// 递增',
    'static int increment(int n) { return n+1; }',
    'static int increment(int n)',
  ],
  [
    'typescript',
    '/** 递增 */',
    'export function increment(n: number): number { return n+1; }',
    'export function increment(n: number): number',
  ],
])('%s 在服务仅返回唯一的跨文件定义时补回签名和文档', async (lang, note, code, label) => {
  const result = await resolveSymbolHover({ ...reference([note, code]), language: lang });
  expect(result.contents).toEqual([{ language: lang, value: label }, '递增']);
  expect(result.range).toBeUndefined();
});

it('Python 采用定义后的文档串，并保留引用处推断出的具体类型及范围', async () => {
  const ctx = reference(['def increment(n):', '    """递增"""', '    return n+1'], 0);
  const result = {
    contents: { language: 'python', value: 'def increment(n: int) -> int' },
    range: { start: ctx.symbol.position },
  };
  expect(await resolveSymbolHover({ ...ctx, result, language: 'python' })).toEqual({
    contents: [result.contents, '递增'],
    range: result.range,
  });
});

it('只支持参数提示的服务使用左括号之后的位置，正文变化后不得返回旧文档', async () => {
  const ctx = reference([]);
  const query = vi.fn(async (method) =>
    method === 'signatureHelp'
      ? { signatures: [{ label: 'increment(n)', documentation: '递增' }] }
      : null,
  );
  const hover = await resolveSymbolHover({ ...ctx, query, language: 'python' });
  expect(query).toHaveBeenLastCalledWith(
    'signatureHelp',
    expect.objectContaining({ position: ctx.symbol.call }),
  );
  expect(hover.contents).toEqual([{ language: 'python', value: 'increment(n)' }, '递增']);
  let cancelled = false;
  const interrupted = await resolveSymbolHover({
    ...ctx,
    language: 'python',
    /** 模拟服务返回前正文已变化。 */
    query: async () => {
      cancelled = true;
      return null;
    },
    /** 读取请求的过期状态。 */
    stale: () => cancelled,
  });
  expect(interrupted).toBeNull();
  expect(ctx.excerpt).not.toHaveBeenCalled();
});

it('定义有歧义或落在工作区以外时不读取本地文件', async () => {
  const ctx = reference([]);
  const local = { uri: 'file:///project/a.py', range: { start: ctx.symbol.position } };
  for (const links of [
    [local, local],
    [{ ...local, uri: 'file:///project-other/a.py' }],
    [{ ...local, uri: 'https://example.org/a.py' }],
  ]) {
    const query = vi.fn(async (method) => (method === 'definition' ? links : null));
    await resolveSymbolHover({ ...ctx, query, language: 'python' });
    expect(query.mock.calls.map(([name]) => name)).toEqual(['definition', 'signatureHelp']);
  }
  expect(ctx.excerpt).not.toHaveBeenCalled();
});

it('用户包已有说明时不查询同名标准库，注释内也不推测方法', async () => {
  const ctx = reference([]);
  const result = { contents: [{ language: 'typescript', value: 'custom.includes()' }, '业务说明'] };
  expect(await resolveSymbolHover({ ...ctx, result, language: 'javascript' })).toBe(result);
  expect(ctx.query).not.toHaveBeenCalled();
  const model = {
    /** 提供看似方法调用的行注释。 */
    getLineContent: () => '// x.includes()',
    tokenization: {
      /** 整行均由注释标记覆盖。 */
      getLineTokens: () => ({
        /** 返回唯一标记的索引。 */
        findTokenIndexAtOffset: () => 0,
        /** 使用 Monaco 注释类型。 */
        getStandardTokenType: () => 1,
      }),
    },
  };
  expect(
    hoverSymbol(model, { lineNumber: 1 }, { word: 'includes', startColumn: 6, endColumn: 14 }),
  ).toBeNull();
});

it('标准库、参数和服务元数据跟随语言，项目注释与标签内代码保持原文', async () => {
  await i18n.changeLanguage('zh');
  expect(lspLocale()).toEqual('zh-CN');
  const { default: methods } = await import('virtual:mokidown-javascript-methods');
  const docs = methods.includes.find((x) => x.receiver === 'String').docs;
  const input = {
    label: 'includes(searchString: string): boolean',
    documentation: docs,
    parameters: [{ label: [9, 21] }],
  };
  const translated = await localizedSignature(input);
  expect(translated.documentation).toContain('子串');
  expect(translated.parameters[0]).toEqual({ label: [9, 21], documentation: '要查找的子串。' });
  const note = {
    value:
      '\x60\x60\x60typescript\n(method) Custom.includes()\n\x60\x60\x60\nOriginal note\n*@param* \x60searchString\x60 — business key',
  };
  const [zh] = await localizedHover([note], 'includes', 'mde.typescript');
  expect(zh.value).toContain('Original note\n*参数* \x60searchString\x60 — business key');
  const web = {
    value:
      'The div element\n\n![Baseline icon](data:image/svg+xml;base64,AAA)\n[MDN](https://developer.mozilla.org/en-US/docs/Web/HTML/Element/div)',
  };
  const [html] = await localizedHover([web], 'div', 'mde.html');
  expect(html.value).toContain('通用的块级容器');
  expect(html.value).toContain('/zh-CN/');
  await i18n.changeLanguage('en');
  expect(lspLocale()).toEqual('en-US');
  expect(await localizedHover([note], 'includes', 'mde.typescript')).toEqual([note]);
  expect(await localizedSignature(input)).toEqual(input);
});
