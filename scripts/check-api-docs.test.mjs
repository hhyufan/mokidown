import test from 'node:test';
import assert from 'node:assert/strict';
import { auditApiDocs } from './check-api-docs.mjs';

/** 在内存源码上运行公开接口文档审计并返回违规列表。 */
const audit = (source) => auditApiDocs('component.jsx', source);

test('Rust 跨行属性和平台条件不隔断类型文档，上一项注释不会沿用到下一项', () => {
  const report = auditApiDocs(
    'types.rs',
    [
      '/// 发送给页面的事件。',
      '#[derive(Serialize)]',
      '#[serde(',
      '    tag = "type",',
      '    rename_all = "camelCase"',
      ')]',
      'pub(crate) enum Event {}',
      '#[cfg(windows)]',
      'pub(super) struct Session;',
      'struct Internal;',
      'pub type Key = u32;',
      '/// 系统适配。',
      'pub trait Platform {}',
    ].join('\n'),
  );
  assert.deepEqual(report, {
    count: 4,
    missing: [
      { line: 9, name: 'Session' },
      { line: 11, name: 'Key' },
    ],
  });
});

test('Rust 公开函数和模块可见函数都需说明，公开的 Tauri 命令不会重复计数', () => {
  const report = auditApiDocs(
    'mod.rs',
    [
      '/// 读取版本。',
      'pub const fn version() {}',
      '#[tauri::command]',
      'pub async fn invoke() {}',
      '#[cfg(windows)]',
      'pub(crate) fn handle() {}',
      'fn private() {}',
    ].join('\n'),
  );
  assert.deepEqual(report, {
    count: 3,
    missing: [
      { line: 3, name: 'invoke' },
      { line: 6, name: 'handle' },
    ],
  });
});

test('私有 Tauri 命令也需要相邻的中文文档，普通注释和上一个函数的说明不能替代', () => {
  const report = auditApiDocs(
    'lib.rs',
    [
      '/// 读取选中的文件。',
      '#[cfg(windows)]',
      '#[tauri::command]',
      'async fn read() {}',
      '// 这不是接口文档。',
      '#[tauri::command(rename_all = "snake_case")]',
      'pub(crate) async fn save() {}',
      '/// 仅供上方代码说明。',
      '',
      '/// Close the window.',
      '#[command]',
      'fn close() {}',
      '#[tauri::command]',
      '/// 返回安装路径。',
      'fn directory() {}',
      'fn helper() {}',
    ].join('\r\n'),
  );
  assert.deepEqual(report, {
    count: 4,
    missing: [
      { line: 6, name: 'save' },
      { line: 11, name: 'close' },
    ],
  });
});

test('公开类逐一检查方法、访问器、构造器与函数属性，排除私有成员和普通数据', () => {
  const report = audit(`
    /** 文档状态。 */
    class Document {
      #buffer = '';
      #discard() {}
      count = 0;
      constructor() {}
      /** 读取正文。 */
      get value() { return this.#buffer; }
      set value(text) { this.#buffer = text; }
      static from() {}
      save = async () => {};
    }
    export { Document as EditorDocument };
    export default Document;
    /** 输出格式。 */
    export const Format = class {
      render() {}
    };
  `);
  assert.equal(report.count, 8);
  assert.deepEqual(
    report.missing.map((item) => item.name),
    ['Document.constructor', 'Document.value', 'Document.from', 'Document.save', 'Format.render'],
  );
});

test('插件类型声明逐项检查嵌套方法与重载，忽略未导出的内部类型', () => {
  const report = auditApiDocs(
    'index.d.ts',
    `
    interface Internal { read(): void }
    export type Status = 'ok';
    /** 插件接口。 */
    export interface Api {
      editor: {
        /** 读取活动文档。 */
        read(): string;
        read(id: string): string;
      };
    }
    /** 插件错误。 */
    export class Failure extends Error {
      constructor(code: number);
    }
    export const VERSION: string;
  `,
  );
  assert.equal(report.count, 7);
  assert.deepEqual(
    report.missing.map((item) => item.name),
    ['Status', 'read', 'constructor', 'VERSION'],
  );
});

test('按声明统计公开接口，同一函数的多个出口只检查一次', () => {
  assert.deepEqual(
    audit(`
    /** 读取渲染缓存。 */
    export function load() {}
    export default load;
    export { load as read };
    export { other } from './other';
    function privateHelper() {}
    export const size = 1;
    // 清空渲染缓存。
    export const reset = () => {}, clear = function () {};
    export class Store {}
  `),
    { count: 4, missing: [{ line: 11, name: 'Store' }] },
  );
});

test('区分相邻注释、无关头注释、上一行尾注释与中文字符串', () => {
  const { missing } = audit(`
    /** 页面入口 */

    export default function View() { return <p>文本</p> }
    const label = "中文"; // 只是标签
    export const handler = () => label;
    /** Original */
    export function another() {}
    // 支持多行注释
    // @returns {void}
    export function update() {}
  `);
  assert.deepEqual(
    missing.map((item) => item.name),
    ['View', 'handler', 'another'],
  );
});

test('检查 React 包装的本地组件、别名和匿名默认函数', () => {
  assert.deepEqual(
    audit(`
    const Button = React.memo(forwardRef(function Button() {}));
    export { Button as IconButton };
    function Preview() {}
    export default memo(Preview);
  `),
    {
      count: 2,
      missing: [
        { line: 2, name: 'Button' },
        { line: 4, name: 'Preview' },
      ],
    },
  );
  assert.deepEqual(audit('export default () => null;').missing, [{ line: 1, name: 'default' }]);
});

test('只检查 Zustand 状态工厂公开的操作，忽略持久化配置、内部函数和数据对象', () => {
  const report = audit(`
    import { create as define } from 'zustand';
    import { persist as save } from 'zustand/middleware';
    const initial = (set) => ({
      label: '名称',
      /** 打开文档。 */
      open: () => set(() => ({ run: () => {} })),
      reset() {},
      nested: { fn() {} },
    });
    const store = cache ?? define(save(initial, { partialize: (s) => s }));
    export default define((set) => {
      const internal = () => {};
      return { async reload() {}, stop: () => {} };
    });
  `);
  assert.equal(report.count, 4);
  assert.deepEqual(
    report.missing.map((row) => row.name),
    ['reset', 'reload', 'stop'],
  );
  assert.equal(audit('export default create((set) => ({ local() {} }));').count, 0);
});
