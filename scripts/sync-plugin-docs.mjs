import { rm, cp, mkdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
await import('./build-plugin-docs.mjs');
const root = resolve(import.meta.dirname, '..');
const server = resolve(
  process.argv[2] || process.env.MDE_SERVER_DIR || resolve(root, '../mde-server'),
);
if (JSON.parse(await readFile(resolve(server, 'package.json'), 'utf8')).name !== 'mde-server')
  throw new Error('Expected the mde-server project directory');
for (const base of ['public', 'src/site', 'public/app', 'src/site/app']) {
  const target = resolve(server, base, 'docs/plugins');
  await mkdir(target, { recursive: true });
  for (const name of ['practice.js', 'practice.css'])
    await rm(resolve(target, name), { force: true });
  await cp(resolve(root, 'public/docs/plugins'), target, { recursive: true });
}
console.log(`Plugin documentation copied to ${server}`);
