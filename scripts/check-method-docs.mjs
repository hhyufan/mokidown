import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { scriptMethods } from './method-docs.mjs';
import { bridgeMethods, rustMethods } from './native-method-docs.mjs';

// 插件文档部署副本由 docs/plugin-development 的源码构建，另有同步校验。
const generated = /^public\/docs\/plugins\//;
const files = execFileSync(
  'git',
  ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
  {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  },
).split('\0');
let total = 0;
let missing = 0;
for (const file of files) {
  if (!/\.(?:[cm]?[jt]sx?|rs|kt|ps1)$/.test(file) || generated.test(file) || !existsSync(file))
    continue;
  const text = readFileSync(file, 'utf8');
  const methods = file.endsWith('.rs')
    ? rustMethods(text)
    : /\.(?:kt|ps1)$/.test(file)
      ? bridgeMethods(file, text)
      : scriptMethods(file, text);
  total += methods.length;
  for (const method of methods) {
    if (method.documented) continue;
    console.error(file + ':' + method.line + '  ' + method.name + ' 缺少中文职责说明');
    missing++;
  }
}
console.log('检查 ' + total + ' 个方法，缺少中文文档 ' + missing + ' 个。');
if (missing) process.exitCode = 1;
