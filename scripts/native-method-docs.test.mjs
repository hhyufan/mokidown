import test from 'node:test';
import assert from 'node:assert/strict';
import { bridgeMethods, rustMethods } from './native-method-docs.mjs';

test('识别多行 Rustdoc、属性、内部函数和 trait 声明，排除外部符号', () => {
  const source = [
    '/// 从当前会话读取文档。',
    '/// # Errors',
    '#[inline]',
    'fn read() { fn helper() {} }',
    'trait Record { fn write(&self); }',
    'extern "C" { fn imported(); }',
    '/// 无关的过期注释。',
    '',
    'fn other() {}',
  ].join('\r\n');
  assert.deepEqual(
    rustMethods(source).map(({ name, documented }) => [name, documented]),
    [
      ['read', true],
      ['helper', false],
      ['write', false],
      ['other', false],
    ],
  );
});

test('Kotlin 允许 KDoc 后跟注解，忽略字符串中的函数示例', () => {
  const source =
    '/** 获取当前授权的目录。 */\n@JvmStatic\nprivate fun read() {}\nval x = """\nfun demo() {}\n"""\nfun missing() {}';
  assert.deepEqual(
    bridgeMethods('Bridge.kt', source).map(({ name, documented }) => [name, documented]),
    [
      ['read', true],
      ['missing', false],
    ],
  );
});

test('PowerShell 帮助块应紧邻函数，普通行注释不计入', () => {
  const source =
    '<#\n.SYNOPSIS\n检查当前可用窗口。\n#>\nfunction Get-Window {}\n# 模拟文件更新\nfunction Update-File {}';
  assert.deepEqual(
    bridgeMethods('check.ps1', source).map(({ name, documented }) => [name, documented]),
    [
      ['Get-Window', true],
      ['Update-File', false],
    ],
  );
});
