import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { execFile } from 'node:child_process';
import { createPluginProject, resolveTemplate } from './create-plugin.mjs';
import { createPluginDevServer } from './plugin-dev.mjs';
import { verifyPluginPackage } from '../shared/plugin-package.mjs';
import { mountTestPlugin } from './lib/plugin-test-host.mjs';
import { packagePlugin } from './lib/package-plugin.mjs';
const execute = promisify(execFile);
test('scaffold builds independently and development serves verified changes without publishing a broken build', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'moki-plugin-tools-'));
  const project = join(parent, 'reading');
  let server;
  try {
    await createPluginProject(project, 'example.reading');
    await assert.rejects(createPluginProject(project, 'example.reading'), /already exists/);
    await execute(process.execPath, ['.moki.mjs', 'pack', join(parent, 'artifacts')], {
      cwd: project,
    });
    server = await createPluginDevServer(project, { port: 0, watchFiles: false });
    const first = await verifyPluginPackage(await fetch(server.url).then((res) => res.text()));
    assert.equal(first.pkg.id, 'example.reading');
    const path = join(project, 'src/index.mjs'),
      source = await readFile(path, 'utf8');
    await writeFile(path, source + '\n// changed\nconsole.log("development edit");');
    await server.rebuild();
    const second = await verifyPluginPackage(await fetch(server.url).then((res) => res.text()));
    assert.notEqual(first.digest, second.digest);
    await writeFile(path, 'const = broken');
    await server.rebuild();
    assert.equal((await fetch(server.url)).status, 503);
    await writeFile(path, source);
    await server.rebuild();
    assert.equal(
      (await verifyPluginPackage(await fetch(server.url).then((res) => res.text()))).digest,
      first.digest,
    );
    assert.equal((await fetch(server.url + '/../unknown')).status, 404);
  } finally {
    await server?.close();
    await rm(parent, { recursive: true, force: true });
  }
});

test('脚手架默认选择 TypeScript 注入，JavaScript 不提供 DI，旧组合入口仍可创建', () => {
  assert.equal(resolveTemplate({}), 'nest');
  assert.equal(resolveTemplate({ language: 'ts', di: false }), 'starter');
  assert.equal(resolveTemplate({ language: 'js' }), 'starter');
  assert.equal(resolveTemplate({ template: 'starter' }), 'starter');
  for (const options of [
    { language: 'js', di: true },
    { language: 'javascript', template: 'nest' },
    { template: 'jimple' },
  ])
    assert.throws(() => resolveTemplate(options), /JavaScript 不支持 DI/);
});

for (const [template, language] of [
  ['express', 'ts'],
  ['express', 'js'],
  ['nest', 'ts'],
  ['starter', 'ts'],
  ['starter', 'js'],
  ['legacy', 'ts'],
  ['legacy', 'js'],
])
  test(template + ' ' + language + ' handles the first frame, actions and commands', async (t) => {
    const base = await mkdtemp(join(tmpdir(), 'moki-starter-'));
    t.after(() => rm(base, { recursive: true, force: true }));
    await execute(
      process.execPath,
      [
        join(import.meta.dirname, 'create-plugin.mjs'),
        'notes',
        'local.notes',
        '--name',
        '小笔记',
        ...(template === 'nest'
          ? ['--di']
          : template === 'starter'
            ? ['--no-di']
            : ['-t', template]),
        ...(language === 'js' ? ['--language', 'js'] : []),
      ],
      { cwd: base },
    );
    const project = join(base, 'notes');
    const manifest = JSON.parse(await readFile(join(project, 'manifest.json'), 'utf8'));
    assert.equal(manifest.name, '小笔记');
    assert.equal(manifest.entry, 'src/index.' + language + (template === 'legacy' ? 'x' : ''));
    const entry = await readFile(join(project, manifest.entry), 'utf8');
    if (template === 'express') assert.match(entry, /expressPlugin\(/);
    const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
    assert.equal(!!pkg.devDependencies.typescript, language === 'ts');
    assert.equal(pkg.dependencies?.jimple, undefined);
    if (template === 'nest') assert.match(entry, /@Module\(/);
    // 修改生成的视图后检查宿主实际输出，防止只创建了未接入的组件文件。
    const view = join(project, 'src/views/summary.' + language + 'x');
    const component = await readFile(view, 'utf8');
    assert.match(component, /<button id="copy"/);
    await writeFile(view, component.replace('正文共', '预览统计'));
    const host = await mountTestPlugin(t, project, (method, args, ui) => {
      if (method === 'editor.getActiveDocument')
        return { id: 'a', name: 'example.mnote', content: 'A B' };
      if (method === 'customEditor.register')
        ui(args.id, 'a', { type: 'viewReady', content: 'A B' });
      return true;
    });
    const status = await host.waitFor('statusBar.addItem');
    assert.equal(status.text, '2 字符');
    const { viewModel, viewId } = await host.waitFor('customEditor.setViewModel');
    const [label, button] = viewModel.blocks[0].children;
    assert.equal(label.props.text, '预览统计 2 个字符');
    assert.equal(button.component, 'Button');
    host.ui(viewId, 'a', { type: 'uiAction', actionId: button.id, value: button.props.value });
    assert.deepEqual(await host.waitFor('clipboard.writeText'), { text: '2' });
    host.send({ type: 'command', id: 'stats.copy' });
    assert.deepEqual(await host.waitFor('clipboard.writeText'), { text: '2' });
  });

test('all optional templates package, old imperative entries still start once', async (t) => {
  const base = await mkdtemp(join(tmpdir(), 'moki-templates-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  for (const template of ['reading', 'command', 'style']) {
    const path = await createPluginProject(join(base, template), 'test.' + template, { template });
    const result = await packagePlugin(path);
    assert.equal((await verifyPluginPackage(result.text)).pkg.id, 'test.' + template);
  }
  const project = join(base, 'command');
  await writeFile(
    join(project, 'src/index.mjs'),
    "import {definePlugin} from '@mokidown/sdk'; definePlugin(api => api.commands.register('legacy','Legacy',()=>{}));",
  );
  const host = await mountTestPlugin(t, project, () => true);
  assert.equal((await host.waitFor('command.register')).id, 'legacy');
});
