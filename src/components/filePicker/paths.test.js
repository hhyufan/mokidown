import { describe, expect, it } from 'vitest';
import { availableName, crumbs, expandPath, maskMatches, resolvePath, typedNames, validName, withExtension } from './paths';

describe('Windows 文件选择器路径', () => {
  it('支持相对路径、盘根、UNC 共享及环境别名', () => {
    expect(resolvePath('C:\\src', '../repo/demo.js')).toBe('C:\\repo\\demo.js');
    expect(resolvePath('C:\\src', '\\docs')).toBe('C:\\docs');
    expect(resolvePath('C:\\src', 'F:')).toBe('F:\\');
    expect(resolvePath('\\\\host\\share\\src', '../../assets')).toBe('\\\\host\\share\\assets');
    expect(crumbs('\\\\host\\share\\src').map((item) => item.path)).toEqual(['\\\\host\\share\\', '\\\\host\\share\\src']);
    const locations = { aliases: { TEMP: 'D:\\tmp' }, folders: [['home', 'C:\\Users\\demo']] };
    expect(expandPath('~\\书签', locations)).toBe('C:\\Users\\demo\\书签');
    expect(expandPath('%temp%\\a', locations)).toBe('D:\\tmp\\a');
    expect(expandPath('%SECRET%', locations)).toBe('%SECRET%');
  });
  it('拒绝设备、备用数据流和非法文件名', () => {
    for (const value of ['COM1.txt', 'NUL', 'a.', 'a:meta', 'hi ', 'a?b', 'a|b']) expect(validName(value)).toBe(false);
    for (const path of ['\\\\?\\C:\\x', '\\\\.\\UNC\\path', 'D:folder', 'C:\\dir\\nul', '\\\\host']) {
      expect(resolvePath('C:\\src', path)).toBe('');
    }
  });
  it('多选的带引号文件名不会拆开空格或被单选模式接受', () => {
    expect(typedNames('"a 1.md" "b.md"', true)).toEqual(['a 1.md', 'b.md']);
    expect(typedNames('"a 1.md" "b.md"', false)).toEqual([]);
    expect(typedNames('a 1.md', false)).toEqual(['a 1.md']);
    expect(typedNames('"unclosed', true)).toEqual([]);
  });
  it('掩码支持分号和中文字符，自动编号和后缀保留已有文件类型', () => {
    expect(maskMatches('文档.TXT', '*.md;文?.txt')).toBe(true);
    expect(maskMatches('README', '*.*')).toBe(true);
    expect(maskMatches('x[1].txt', 'x[1].*')).toBe(true);
    expect(maskMatches('lib.ts', 'lib*.js')).toBe(false);
    expect(availableName('a.md', [{ name: 'A.md' }, { name: 'a (2).md' }])).toBe('a (3).md');
    expect(withExtension('a', { extensions: ['md'] })).toBe('a.md');
    expect(withExtension('a.ts', { extensions: ['md'] })).toBe('a.ts');
  });
});
