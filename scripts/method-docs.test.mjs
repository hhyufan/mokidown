import test from 'node:test';
import assert from 'node:assert/strict';
import { scriptMethods } from './method-docs.mjs';

/** 从独立的 TypeScript 片段中提取待补文档的声明名称，按源码顺序断言。 */
function missing(source) {
  return scriptMethods('fixture.tsx', source)
    .filter((method) => !method.documented)
    .map((method) => method.name);
}

test('检查局部函数、对象方法、私有成员、访问器和类型签名，跳过匿名实参', () => {
  assert.deepEqual(
    missing(
      [
        'interface Read { read(): string }',
        'class Store { constructor() {} get value() { return 0 } set value(x) {} #release() {}',
        '  refresh = () => {} }',
        'function outer() { const inside = () => 0; return [1].map(x => x + 1) }',
        'const client = { async send() {}, stop: function close() {} }',
        'window.onmessage = () => {}',
        'export default () => <main />',
      ].join('\n'),
    ),
    [
      'read',
      'constructor',
      'value',
      'value',
      '#release',
      'refresh',
      'outer',
      'inside',
      'send',
      'stop',
      'window.onmessage',
      'default',
    ],
  );
});

test('包装函数按绑定名检查一次，装饰器前的中文说明有效', () => {
  assert.deepEqual(
    missing(
      [
        '/** 渲染当前标签的文档标题。 */',
        'const Header = React.memo(forwardRef(function Title() { return null }))',
        'const send = useCallback(() => {}, [])',
        'class Controller {',
        '  /** 按当前账号列出文档。 */',
        "  @Get('/')",
        '  list() {}',
        '}',
        '/** 创建用于比较版本的回调。 */',
        'function factory() { return /** 判断两个版本的内容是否相同。 */ function equal() {} }',
      ].join('\n'),
    ),
    ['send'],
  );
});

test('文件说明、参数标签、占位符、英文、普通注释及相隔空行的注释均不能代替职责说明', () => {
  for (const note of [
    '/** @file 文件级别说明 */',
    '/** @param id 文档编号 */',
    '/** TODO 补充中文说明 */',
    '/** 待补充方法文档 */',
    '/** 方法说明 */',
    '/** Read document */',
    '// 读取当前文档',
    '/** 读取当前文档。 */\n',
  ])
    assert.deepEqual(missing(note + '\nfunction read() {}'), ['read'], note);
  assert.deepEqual(
    missing(
      '/**\n * 读取当前文档。\n * @returns 文档正文\n */\nfunction read() {}\nfunction write() {}',
    ),
    ['write'],
  );
});

test('不接受含语法错误的源码作为通过结果', () => {
  assert.throws(() => missing('function broken( {'), /fixture\.tsx:/);
});
