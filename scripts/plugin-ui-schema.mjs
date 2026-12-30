import { format } from 'prettier';
import { readFile, writeFile } from 'node:fs/promises';
import { extractUiSchema } from './lib/plugin-ui-schema.mjs';

const sdk = new URL('../plugins/sdk/', import.meta.url);
const schema = extractUiSchema(await readFile(new URL('index.d.ts', sdk), 'utf8'));
const output = new URL('ui-schema.json', sdk);
const text = await format(JSON.stringify(schema), { parser: 'json', printWidth: 100 });
if (process.argv.includes('--check')) {
  if ((await readFile(output, 'utf8')).replaceAll('\r\n', '\n') !== text)
    throw new Error('SDK 界面声明已变化，请运行 npm run plugin:schema 后提交生成结果');
} else {
  await writeFile(output, text);
}
