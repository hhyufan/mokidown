import { describe, expect, it } from 'vitest';
import { cleanCommentInsertion, commentContext } from './inlineComment';

/** 模拟模型返回未经整理的字符串，用光标两侧的原文验证实际插入结果。 */
function insertion(language, prefix, text, suffix = '') {
  const context = { language, prefix, suffix };
  return cleanCommentInsertion(text, context, commentContext(context));
}

describe('在光标所在源码语境识别注释', () => {
  it('前后注释已经说明环境限制时，拒绝复述但接受独立的清理约束', () => {
    const written = '// jsdom 没有 ResizeObserver，组件尺寸监听需要它。';
    const echo =
      'jsdom 没有 ResizeObserver，这里提供一个空实现，让组件挂载时的尺寸监听和清理路径都能正常执行。';
    expect(insertion('js', '// ', echo, '\n' + written)).toBe('');
    expect(insertion('js', written + '\n//', echo)).toBe('');
    expect(
      insertion('js', '// ', '卸载时必须断开 ResizeObserver，避免重复通知。', '\n' + written),
    ).toBe('卸载时必须断开 ResizeObserver，避免重复通知。');
    expect(insertion('js', written + '\ninitialize();\n// ', echo)).toBe(echo);
    expect(
      insertion('ts', '/**\n * Reset the test environment.\n * ', 'Reset the test environment'),
    ).toBe('');
  });

  it.each([
    ['javascript', 'const url = "https://test"; //', '//'],
    ['TSX', 'const r = /[//]/; // 参与测试', '//'],
    ['c++', '/* 旧注释 */ work(); //', '//'],
    ['python', 'path = "#anchor" #', '#'],
    ['bash', 'echo $#; #', '#'],
    ['yaml', 'file: http://localhost#name #', '#'],
    ['sql', "select '--' -- ", '--'],
    ['lua', 'return x --', '--'],
  ])('识别 %s 行尾注释并忽略前面的字符串、正则和已闭合注释', (language, prefix, marker) => {
    expect(commentContext({ language, prefix })).toMatchObject({ kind: 'line', marker });
  });

  it.each([
    ['js', '// /*\n/**\n * ', '/*', '*/'],
    ['sql', 'SELECT name /*', '/*', '*/'],
    ['css', 'h1 { /* ', '/*', '*/'],
    ['html', "It's a test <!--", '<!--', '-->'],
    ['lua', '--[[', '--[[', ']]'],
  ])('允许 %s 块注释跨行但在闭合符之后恢复源码补全', (language, prefix, marker, end) => {
    expect(commentContext({ language, prefix })).toMatchObject({ kind: 'block', marker, end });
    expect(commentContext({ language, prefix: prefix + end })).toBeNull();
  });

  it.each([
    ['js', 'const x = "https://example.org/path'],
    ['js', 'const x = "a\\"//'],
    ['js', 'const x = \x60first\n// second'],
    ['js', 'https://example.org'],
    ['js', 'const r = /[//]/;'],
    ['js', 'a / b + c'],
    ['js', '/* // */ next()'],
    ['js', '// ignore /*\r\nconst n = 1;'],
    ['python', 'text = """\n# Heading'],
    ['python', 'x = 123 // 2'],
    ['sh', 'echo $#'],
    ['yaml', 'url: https://example.org/#anchor'],
    ['html', '<a title="<!--'],
    ['sql', "SELECT 'it''s --"],
    ['markdown', '# 标题'],
    ['markdown', '记录 \x60//\x60 以及 https://example.org //'],
    ['mermaid', 'A --> B[https://example.org]'],
    ['plaintext', '//'],
  ])('不拦截 %s 的普通输入 %j', (language, prefix) => {
    expect(commentContext({ language, prefix })).toBeNull();
  });
});

describe('注释只补当前行的自然语言', () => {
  it.each([
    'const { tokens } = highlighter.codeToTokens(source, { lang });\nconst html = render(tokens);',
    '\n// let count = 2;',
    'export async function fetchData() {',
    'console.log(value);',
    'expect(tokens).toEqual(expected);',
    'count = value + 1',
    'return count + 1;',
    'if (flag) work()',
    '\x60\x60\x60js\nfoo()\n\x60\x60\x60',
    'SELECT x FROM notes;',
    '///',
  ])('拒绝代码和没有正文的标记 %j', (value) => {
    expect(insertion('js', '//', value)).toBe('');
  });

  it('剥离重复注释标记与左右回显，裸标记后才补分隔空格', () => {
    expect(insertion('js', '//', '// // 校验输入。')).toBe(' 校验输入。');
    expect(insertion('js', 'run(); // ', '  // 校验输入。')).toBe('校验输入。');
    expect(insertion('py', '# 校验', '# 校验所有输入。', '输入。')).toBe('所有');
    expect(insertion('sql', '-- ', '-- 查询记录')).toBe('查询记录');
    expect(insertion('jsx', '// Parse', 'Parse the token stream.')).toBe(' the token stream.');
    expect(insertion('js', '// Inspect ', 'Inspect the token stream.')).toBe('the token stream.');
    expect(insertion('js', '// 继续', '继续')).toBe('');
  });

  it('保留说明中的代码引用和链接，不带入模型追加的下一行', () => {
    expect(insertion('js', '//', '调用 read() 处理 \x60null\x60。')).toBe(
      ' 调用 read() 处理 \x60null\x60。',
    );
    expect(insertion('js', '// ', 'https://example.org/path')).toBe('https://example.org/path');
    expect(insertion('js', '// ', '/notes 下的链接')).toBe('/notes 下的链接');
    expect(insertion('js', '// ', 'let users retry the upload')).toBe('let users retry the upload');
    expect(insertion('js', '// ', '处理换行符 \\n。')).toBe('处理换行符 \\n。');
    expect(insertion('js', '// ', '保存设置\\nconst x = 1')).toBe('保存设置');
    for (const newline of ['\n', '\r\n', '\r', '\u2028', '\u2029']) {
      expect(insertion('js', '//', '保存设置' + newline + 'const x = 1')).toBe(' 保存设置');
    }
  });

  it('块注释保留既有的星号和结束符，拒绝越界内容', () => {
    expect(insertion('ts', '/**\n * ', '* 解析配置。 */\nconst x = 1;', '\n */')).toBe(
      '解析配置。',
    );
    expect(insertion('css', '/*', '/* 背景色 */ color: red;', ' */')).toBe(' 背景色');
    expect(insertion('js', '/*', '*/ doWork();')).toBe('');
    expect(insertion('js', '/* 完成*', '/ doWork();')).toBe('');
    expect(insertion('js', '/* ', '完成*', '/ doWork();')).toBe('');
    expect(insertion('html', '<!-- ', '<!-- 顶部导航 --> <script>', ' -->')).toBe('顶部导航');
    expect(insertion('html', '<!-- ', '顶部导航 --!> <footer>')).toBe('顶部导航');
  });
});
