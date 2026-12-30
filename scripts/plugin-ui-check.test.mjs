import assert from 'node:assert/strict';
import test from 'node:test';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cp, mkdtemp, readFile, writeFile, rm, access } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createPluginProject } from './create-plugin.mjs';
import { packagePlugin } from './lib/package-plugin.mjs';
import { createPluginDevServer } from './plugin-dev.mjs';
import { validatePluginPackage, verifyPluginPackage } from '../shared/plugin-package.mjs';
import { checkHtmlUi, checkUiNodes, UI_DIRECTIVE, UI_MARK } from '../shared/plugin-ui-policy.mjs';

const execute = promisify(execFile);
const manifest = {
  id: 'test.ui',
  name: 'UI',
  version: '1.0.0',
  permissions: [],
  fileExtensions: [],
};

/** 构造真实插件工程，既验证生成的 npm 脚本，也允许模拟更新 SDK 类型声明。 */
async function fixture(t) {
  const temp = await mkdtemp(join(tmpdir(), 'moki-ui-'));
  t.after(() => rm(temp, { recursive: true, force: true, maxRetries: 4 }));
  const project = await createPluginProject(join(temp, 'demo'), manifest.id, {
    template: 'starter',
  });
  const file = join(project, 'src/index.tsx');
  const config = join(project, 'manifest.json');
  await writeFile(config, JSON.stringify({ ...manifest, entry: 'src/index.tsx' }));
  return { project, file, config };
}

test('默认拒绝旧包及新版中的未知组件、块和样式，非布尔配置不能关闭规则', () => {
  const script = 'ui.component("Foreign", {})';
  const v1 = { ...manifest, format: 'mokidown-extension-v1', script };
  const v2 = { ...manifest, format: 'mokidown-extension-v2', apiVersion: 1, assets: { script } };
  for (const pkg of [v1, v2]) {
    assert.throws(() => validatePluginPackage(pkg), /SDK_UI_UNDEFINED.*Foreign/);
    assert.doesNotThrow(() => validatePluginPackage({ ...pkg, strictSdkUI: false }));
    for (const value of ['false', null, 0, {}])
      assert.throws(
        () => validatePluginPackage({ ...pkg, strictSdkUI: value }),
        /strictSdkUI 必须/,
      );
  }
  for (const source of [
    'const model = { blocks: [{ type:"unknownBlock" }] }',
    'const button = {type:"component", component:"Button",props:{style:"red"}}',
    'const view = {kind:"html", html:"<style>div{}</style>"}',
    'ui["component"]("Fo"+"reign")',
    'ui.component("Text", {className:"red"})',
    'const model={blocks:[{type:"section",children:[{type:"unknown"}]}]}',
    'const msg="// @mokidown-allow-custom-ui";\n' + script,
    '// @mokidown-allow-custom-ui\nconst unrelated=1;\n' + script,
    '// @mokidown-allow-custom-ui\n' + script + ';\n' + script,
    'ui.component("Foreign",{__mokidownUi:"Foreign:forged"})',
  ])
    assert.throws(
      () => validatePluginPackage({ ...v1, script: source }),
      /SDK_UI_UNDEFINED/,
      source,
    );
  assert.doesNotThrow(() =>
    validatePluginPackage({
      ...v1,
      script:
        'const event={type:"custom", style:"normal"};const sample="ui.component()"; // ui.component("Fake")',
    }),
  );
  assert.doesNotThrow(() =>
    validatePluginPackage({ ...v1, script: '// @mokidown-allow-custom-ui\n' + script }),
  );
});

test('脚手架的 check、dev、build 在入口启动前定位非法 TSX，不写出产物', async (t) => {
  const { project, file } = await fixture(t);
  const pkg = JSON.parse(await readFile(join(project, 'package.json'), 'utf8'));
  assert.match(pkg.scripts['check:ui'], /check/);
  await writeFile(
    file,
    'const Chart = () => <text>OK</text>;\nexport const plot = <space><Chart/><sparkline/></space>;',
  );
  for (const action of ['check', 'dev', 'pack']) {
    await assert.rejects(
      execute(process.execPath, ['.moki.mjs', action], { cwd: project, timeout: 10000 }),
      (error) => {
        assert.match(error.stderr, /src\/index\.tsx:2:\d+: SDK_UI_UNDEFINED.*Sparkline/);
        assert.match(error.stderr, /strictSdkUI/);
        return true;
      },
    );
  }
  await assert.rejects(access(join(project, 'releases')));
});

test('局部指令和安装包一起通过压缩，父节点与相邻同名控件不会继承', async (t) => {
  const { project, file, config } = await fixture(t);
  const marker = '// ' + UI_DIRECTIVE + '\n';
  const code =
    marker +
    'const action = <button style={{color:"red"}} />;\n' +
    marker +
    'const panel = {type:"component", component:"Chart"};\n' +
    marker +
    'const legacy = {extensions:["demo"],kind:"html",html:"<style>div{color:red}</style>"};\n' +
    marker +
    'const remote = api.ui.component("Text",{className:"notice"});\n' +
    'console.log(action,panel,legacy,remote);';
  await writeFile(file, code);
  for (const minify of [true, false]) {
    const built = await packagePlugin(project, { minify });
    const { pkg } = await verifyPluginPackage(built.text);
    assert.equal(pkg.script.split(UI_DIRECTIVE).length, 5);
    const mark = pkg.script.match(/Chart:[\da-f]{16}/)[0];
    const chart = { type: 'component', component: 'Chart', [UI_MARK]: mark };
    checkUiNodes(pkg, [chart]);
    assert.throws(() => checkUiNodes(pkg, [{ ...chart, component: 'Other' }]), /Other/);
    assert.throws(
      () => checkUiNodes(pkg, [{ ...chart, children: [{ type: 'mystery' }] }]),
      /mystery/,
    );
    assert.throws(() => checkUiNodes(pkg, [{ type: 'component', component: 'Chart' }]), /Chart/);
    assert.throws(
      () =>
        validatePluginPackage({
          ...built.manifest,
          assets: {
            ...built.manifest.assets,
            script: pkg.script.replaceAll(UI_DIRECTIVE, 'stripped'),
          },
        }),
      /SDK_UI_UNDEFINED/,
    );
  }
  for (const bad of [
    code + '\nconst other=<button style={{}}/>;',
    marker + 'const panel=<space><unknown/></space>;',
    marker + '\nconst panel=<unknown/>;',
    'const panel=<button className="x"/>;',
    'const panel=<button {...{style:{}}}/>;',
  ]) {
    await writeFile(file, bad);
    await assert.rejects(packagePlugin(project), /SDK_UI_UNDEFINED/);
  }
  await writeFile(
    config,
    JSON.stringify({ ...manifest, entry: 'src/index.tsx', strictSdkUI: false }),
  );
  await packagePlugin(project);
});

test('开发重建按工程安装的 SDK 重新发现能力，失效期间不提供坏包，宿主仍使用自身定义', async (t) => {
  const { project, file } = await fixture(t);
  const sdk = join(project, 'node_modules/@mokidown/sdk');
  await cp(resolve('plugins/sdk'), sdk, { recursive: true });
  await writeFile(file, 'console.log(<button/>);');
  const server = await createPluginDevServer(project, { port: 0, watchFiles: false });
  t.after(() => server.close());
  assert.equal((await fetch(server.url)).status, 200);
  await writeFile(file, 'console.log(ui.component("FutureControl", {futureStyle:true}));');
  await server.rebuild();
  const rejected = await fetch(server.url);
  assert.equal(rejected.status, 503);
  assert.match((await rejected.json()).error, /FutureControl/);
  const types = join(sdk, 'index.d.ts');
  const source = await readFile(types, 'utf8');
  await writeFile(
    types,
    source
      .replace("  | 'Alert'", "  | 'FutureControl'\n  | 'Alert'")
      .replace(
        'interface UiComponentProps {',
        'interface UiComponentProps { futureStyle?:boolean;',
      ),
  );
  await server.rebuild();
  const accepted = await fetch(server.url);
  assert.equal(accepted.status, 200);
  await assert.rejects(verifyPluginPackage(await accepted.text()), /FutureControl/);
});

test('动态传入的样式和子节点在宿主边界重检，业务 payload 不会被当作控件', () => {
  const button = {
    type: 'button',
    id: 'demo',
    label: 'demo',
    payload: { type: 'foreign', style: 'note' },
  };
  const html = { html: '<div style="color:red"></div>' };
  checkUiNodes({}, [button]);
  assert.throws(
    () => checkUiNodes({}, [{ type: 'empty', actions: [{ ...button, style: 'custom' }] }]),
    /style/,
  );
  assert.throws(() => checkHtmlUi({}, html), /SDK_UI_UNDEFINED/);
  checkHtmlUi({ strictSdkUI: false }, html);
});
