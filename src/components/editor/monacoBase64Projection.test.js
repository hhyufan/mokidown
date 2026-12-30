import { describe, expect, it } from 'vitest';
import {
  compactModelEdits,
  createBase64Model,
  createBase64Projection,
  restoreBase64ModelText,
  sourceModelOffset,
  sourceModelPosition,
  sourceModelRange,
  sourceModelValue,
} from './monacoBase64Projection';

const image = `data:image/png;base64,${'ABCD'.repeat(300000)}`;

describe('Base64 model projection', () => {
  it('插件原文与紧凑模型的偏移可双向换算，重复图片和版本变化不会沿用旧位置', () => {
    const uri = 'data:image/png;base64,' + 'A'.repeat(320);
    const source = '😀(' + uri + ')之间(' + uri + ')末尾';
    let version = 1;
    /** 构造可编辑的图片投影模型。 */
    const createModel = value => ({
      /** 读取模拟文本模型当前持有的内容。 */
      getValue: () => value,
      /** 返回当前模型的文本长度以校验增量更新。 */
      getValueLength: () => value.length,
      /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
      getVersionId: () => version,
      /** 读取测试模型指定行列范围内的正文。 */
      getValueInRange() {},
        /** 模拟带撤销记录的模型编辑操作。 */
        pushEditOperations() {},
        /** 将给定改动应用于测试文档。 */
        applyEdits() {},
      /** 用新正文替换测试模型的内容。 */
      setValue(text) { version++; value = text; },
      /** 把测试文本偏移换算成编辑器行列。 */
      getPositionAt: offset => ({ offset }),
      /** 将行列位置换算为文本偏移。 */
      getOffsetAt: position => position.offset,
    });
    const model = createBase64Model({ editor: { createModel } }, source, 'markdown');
    const first = source.indexOf(uri);
    const second = source.lastIndexOf(uri);
    const boundaries = [0, first, first + 1, first + uri.length, second, second + 20, second + uri.length, source.length];
    /** 执行一批修改并更新模型版本号。 */
    const apply = (value, edits) => edits.reduceRight(
      (text, { from, to, text: replacement }) => text.slice(0, from) + replacement + text.slice(to), value,
    );
    /** 核对紧凑文本与还原原文的一致性。 */
    const check = edits => {
      const result = apply(model.getValue(), compactModelEdits(model, edits));
      expect(restoreBase64ModelText(model, result)).toBe(apply(source, edits));
    };
    for (const from of boundaries) {
      for (const to of boundaries) if (to >= from) check([{ from, to, text: '字' }]);
    }
    check([
      { from: first + 1, to: first + 1, text: 'A' },
      { from: first + 6, to: second + 6, text: 'B' },
      { from: second + 8, to: second + 12, text: 'C' },
    ]);
    for (const offset of [first, first + uri.length, second, second + uri.length, source.length]) {
      expect(sourceModelOffset(model, sourceModelPosition(model, offset, () => false))).toBe(offset);
    }
    model.setValue('移动' + source);
    expect(sourceModelOffset(model, { offset: model.getValueLength() })).toBe(source.length + 2);
  });

  it('按 Monaco 倒序偏移同步多光标修改，跳过的版本和换行符变化回读原模型', () => {
    let text = 'abc\r\n😀xyz';
    let version = 1;
    let reads = 0;
    const model = {
      /** 读取模拟文本模型当前持有的内容。 */
      getValue() { reads++; return text; },
      /** 返回当前模型的文本长度以校验增量更新。 */
      getValueLength: () => text.length,
      /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
      getVersionId: () => version,
    };
    expect(sourceModelValue(model)).toBe(text);
    text = 'a中文c\r\n😀xy!';
    expect(sourceModelValue(model, { versionId: ++version, changes: [
      { rangeOffset: 9, rangeLength: 1, text: '!' },
      { rangeOffset: 1, rangeLength: 1, text: '中文' },
    ] })).toBe(text);
    expect(sourceModelValue(model)).toBe(text);
    expect(reads).toBe(1);
    version++;
    text = 'next\r\nline';
    expect(sourceModelValue(model, { versionId: ++version, changes: [
      { rangeOffset: 0, rangeLength: 1, text: 'n' },
    ] })).toBe(text);
    text = 'next\nline';
    expect(sourceModelValue(model, { versionId: ++version, isEolChange: true })).toBe(text);
    expect(reads).toBe(3);
  });

  it('跨行删除两个图片令牌的一部分时只检查首尾行并完整移除令牌', () => {
    const source = 'one ' + image + '\n' + 'body\n'.repeat(500) + image + ' two';
    const checked = [];
    /** 构造可按行读取的投影模型。 */
    const createModel = text => {
      const lines = text.split('\n');
      return {
        /** 按行号获取测试文档中的单行内容。 */
        getLineContent(line) { checked.push(line); return lines[line - 1]; },
        /** 读取测试模型指定行列范围内的正文。 */
        getValueInRange() { throw new Error('无需读取全文'); },
        /** 用新正文替换测试模型的内容。 */
        setValue() {},
          /** 模拟带撤销记录的模型编辑操作。 */
          pushEditOperations() {},
        /** 将给定改动应用于测试文档。 */
        applyEdits(edits) { return edits; },
      };
    };
    class Range {
      /** 按起止行列创建测试用的编辑范围。 */
      constructor(startLineNumber, startColumn, endLineNumber, endColumn) {
        Object.assign(this, { startLineNumber, startColumn, endLineNumber, endColumn });
      }
    }
    const model = createBase64Model({ editor: { createModel }, Range }, source, 'markdown');
    const [{ range }] = model.applyEdits([{ range: new Range(1, 9, 502, 4), text: '' }]);
    expect(checked).toEqual([1, 502]);
    expect(range.startColumn).toBe(5);
    expect(range.endColumn).toBe(model.getLineContent(502).length - 3);
  });

  it('leaves Monaco full-model and range reads compact while the application can read the original', () => {
    /** 为整篇替换测试记录正文与版本变化。 */
    const createModel = (initial) => {
      let value = initial;
      let version = 1;
      return {
        /** 返回测试模型全部正文对应的范围。 */
        getFullModelRange: () => [],
        /** 读取测试模型指定行列范围内的正文。 */
        getValueInRange: () => value,
        /** 读取模拟文本模型当前持有的内容。 */
        getValue() { return this.getValueInRange(this.getFullModelRange()); },
        /** 返回当前测试模型版本，供编辑缓存判断是否失效。 */
        getVersionId: () => version,
        /** 用新正文替换测试模型的内容。 */
        setValue(text) { value = text; version++; },
        /** 模拟带撤销记录的模型编辑操作。 */
        pushEditOperations() {},
        /** 将给定改动应用于测试文档。 */
        applyEdits() {},
      };
    };
    const source = `![first](${image})\n# Next`;
    const model = createBase64Model({ editor: { createModel } }, source, 'markdown');
    expect(model.getValue().length).toBeLessThan(128);
    expect(model.getValueInRange(model.getFullModelRange())).not.toContain(image);
    expect(sourceModelValue(model)).toBe(source);
    expect(sourceModelRange(model, model.getFullModelRange())).toBe(source);
    model.setValue(`${source}\nUpdated`);
    expect(model.getValue().length).toBeLessThan(128);
    expect(sourceModelValue(model)).toBe(`${source}\nUpdated`);
  });

  it('keeps several large images out of the editable text and restores exact source', () => {
    const projection = createBase64Projection();
    const first = `data:image/png;base64,${'ABCD'.repeat(2 * 1024 * 1024)}`;
    const second = `data:image/png;base64,${'EFGH'.repeat(2 * 1024 * 1024)}`;
    const third = `data:image/png;base64,${'IJKL'.repeat(2 * 1024 * 1024)}`;
    const source = `# Images\r\n![one](${first}) text ![two](${second})\r\n<img src="${third}">`;
    const compact = projection.compact(source);
    expect(compact.length).toBeLessThan(400);
    expect(projection.restore(compact)).toBe(source);
    expect(compact.split('\n')).toHaveLength(source.split('\n').length);
    expect(projection.compact(compact)).toBe(compact);
  });

  it('preserves edits, copying, deletion and undo tokens', () => {
    const projection = createBase64Projection();
    const compact = projection.compact(`![one](${image})`);
    expect(projection.restore(`before ${compact} after`)).toBe(`before ![one](${image}) after`);
    expect(projection.restore('deleted')).toBe('deleted');
    expect(projection.restore(compact)).toBe(`![one](${image})`);
    expect(projection.restore(`${compact}\n${compact}`)).toBe(`![one](${image})\n![one](${image})`);
  });

  it('round trips pasted payloads and does not replace ordinary URLs or small data', () => {
    const projection = createBase64Projection();
    const ordinary = '![x](https://example.com/a.png) `data:image/png;base64,AAAA`';
    expect(projection.compact(ordinary)).toBe(ordinary);
    const pasted = projection.compact(image);
    expect(projection.restore(pasted)).toBe(image);
    expect(projection.restore(projection.compact(projection.restore(pasted)))).toBe(image);
  });
});
