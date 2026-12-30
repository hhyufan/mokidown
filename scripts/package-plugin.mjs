import { resolve } from 'node:path';
import { packagePlugin } from './lib/package-plugin.mjs';
const project = process.argv[2];
if (!project)
  throw new Error('Usage: node scripts/package-plugin.mjs <plugin-project> [output-directory]');
const check = process.argv[3] === '--check';
const outDirectory = check ? undefined : resolve(process.argv[3] || 'releases/plugins');
const result = await packagePlugin(project, { outDirectory });
if (check) console.log('✓ ' + result.manifest.id + ' · SDK 界面与安装包校验通过');
else {
  console.log(resolve(outDirectory, result.filename));
  console.log(`SHA-256 (${result.manifest.integrity.mode}): ${result.digest}`);
}
