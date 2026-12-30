import { expect, it } from 'vitest';
import { splitFileName } from './pathUtils';

it.each([
  ['笔记.md', '笔记', '.md'],
  ['.gitignore', '.gitignore', ''],
  ['.env.local', '.env', '.local'],
  ['archive.tar.gz', 'archive.tar', '.gz'],
  ['README', 'README', ''],
  ['', '', ''],
])('拆分 %s 时保持主名与后缀可无损拼回', (value, stem, extension) => {
  expect(splitFileName(value)).toEqual({ stem, extension });
});
