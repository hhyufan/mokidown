/** 同一次构建供官网、Nest 静态站和 GitHub Pages 使用，避免站点与独立体验版漂移。 */
import { spawnSync } from 'node:child_process';
import { access, cp, lstat, readFile, realpath, rm } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const server = await realpath(process.env.MDE_SERVER_DIR || path.join(root, '../mde-server'));
if (JSON.parse(await readFile(path.join(server, 'package.json'), 'utf8')).name !== 'mde-server')
  throw new Error('Expected the mde-server project directory. Set MDE_SERVER_DIR.');
const targets = ['public', 'src/site'].map((name) => path.join(server, name));
for (const target of targets) {
  if ((await realpath(target)) !== target) throw new Error('Unexpected site location: ' + target);
  const app = path.join(target, 'app');
  const current = await lstat(app).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (current && (!current.isDirectory() || current.isSymbolicLink()))
    throw new Error('Unexpected demo location: ' + app);
}

/** 当前构建失败时保留原有站点资源。 */
function build(...args) {
  const result = spawnSync(
    process.execPath,
    [path.join(root, 'node_modules/vite/bin/vite.js'), 'build', ...args],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
  if (result.status !== 0) process.exit(result.status ?? 1);
}

await import('./build-plugin-docs.mjs');
build('--config', 'site/vite.config.mjs');
build('--mode', 'demo', '--base', './', '--outDir', 'dist-app');
const demo = path.join(root, 'dist-app');
await access(path.join(demo, 'index.html'));
await access(path.join(demo, 'docs/plugins/index.html'));
await cp(path.join(root, 'site/showcase'), path.join(demo, 'showcase'), { recursive: true });
await import('./sync-site-features.mjs');
for (const target of targets) {
  const app = path.join(target, 'app');
  await rm(app, { recursive: true, force: true });
  await cp(demo, app, { recursive: true });
  await cp(path.join(demo, 'docs/plugins'), path.join(target, 'docs/plugins'), { recursive: true });
}
console.log('Web demo and SDK docs synced to ' + server);
