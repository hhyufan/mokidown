import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { staticBundleSizes } from './bundle-dependencies.mjs';

test('统计入口的静态依赖，循环和共享模块只记一次，忽略动态导入和非脚本资源', async () => {
  const sources = new Map([
    [
      resolve('main.js'),
      "import './shared.js'; export { x } from './view/part.js'; import('./lazy.js'); // import './unused.js'",
    ],
    [resolve('shared.js'), "import './main.js'; export const x = '中文';"],
    [
      resolve('view/part.js'),
      "import '../shared.js?timestamp'; import './style.css'; export * from './other.mjs';",
    ],
    [resolve('view/other.mjs'), "export const label = 'import(1)'"],
  ]);
  const sizes = await staticBundleSizes(resolve('main.js'), async (file) =>
    Buffer.from(sources.get(file)),
  );
  assert.equal(sizes.size, sources.size);
  for (const [key, value] of sources) assert.equal(sizes.get(key), Buffer.byteLength(value));
});

test('缺失的首屏脚本必须导致检查失败', async () => {
  await assert.rejects(
    staticBundleSizes(resolve('main.js'), async (file) => {
      if (file === resolve('main.js')) return Buffer.from("import './missing.js'");
      throw new Error('missing.js');
    }),
    /missing\.js/,
  );
});

test('多个入口分别可达的共用脚本只计一次，保留每个入口独有的依赖', async () => {
  const entries = [resolve('main.js'), resolve('app.js')];
  const sources = new Map([
    [entries[0], "import './shared.js';import('./app.js');"],
    [entries[1], "import './shared.js';import './session.js';"],
    [resolve('shared.js'), 'export const value = 1;'],
    [resolve('session.js'), 'export const name = "设置";'],
  ]);
  const reads = [];
  const sizes = await staticBundleSizes(entries, async (file) => {
    reads.push(file);
    return Buffer.from(sources.get(file));
  });
  assert.deepEqual(reads, [...sources.keys()]);
  assert.equal(
    sizes.get(resolve('session.js')),
    Buffer.byteLength(sources.get(resolve('session.js'))),
  );
});
