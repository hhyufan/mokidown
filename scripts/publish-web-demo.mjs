/** 发布两个站点目录中的演示、功能区与插件文档。只提交本次构建生成的文件。 */
import { execFileSync } from 'node:child_process';
import path from 'node:path';

const server = path.resolve(
  process.env.MDE_SERVER_DIR || path.join(import.meta.dirname, '../../mde-server'),
);
const outputs = ['public', 'src/site'].flatMap((base) =>
  ['app', 'docs/plugins', 'moki-site.js', 'moki-site.css'].map((name) => base + '/' + name),
);

/** 在指定官网仓库执行 Git 命令，失败时保留真实错误。 */
function git(...args) {
  return execFileSync('git', args, { cwd: server, encoding: 'utf8' }).trim();
}

if (git('branch', '--show-current') !== 'main' || git('status', '--porcelain', '--', ...outputs))
  throw new Error('Run on main with a clean generated site directory.');
await import('./build-web-demo.mjs');
git('add', '--', ...outputs);
if (git('diff', '--cached', '--name-only', '--', ...outputs)) {
  console.log(
    git(
      'commit',
      '--only',
      '-m',
      'chore(site): 更新在线编辑器与功能演示',
      '-m',
      '* 同步官网和独立预览入口的应用资源\n* 同步插件文档及功能演示组件',
      '--',
      ...outputs,
    ),
  );
} else console.log('Web demo is up to date.');
git('push', 'origin', 'main');
