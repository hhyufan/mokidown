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
    const createModel = value => ({
      getValue: () => value,
      getValueLength: () => value.length,
      getVersionId: () => version,
      getValueInRange() {}, pushEditOperations() {}, applyEdits() {},
      setValue(text) { version++; value = text; },
      getPositionAt: offset => ({ offset }),
      getOffsetAt: position => position.offset,
    });
    const model = createBase64Model({ editor: { createModel } }, source, 'markdown');
    const first = source.indexOf(uri);
    const second = source.lastIndexOf(uri);
    const boundaries = [0, first, first + 1, first + uri.length, second, second + 20, second + uri.length, source.length];
    const apply = (value, edits) => edits.reduceRight(
      (text, { from, to, text: replacement }) => text.slice(0, from) + replacement + text.slice(to), value,
    );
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
      getValue() { reads++; return text; },
      getValueLength: () => text.length,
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
    const createModel = text => {
      const lines = text.split('\n');
      return {
        getLineContent(line) { checked.push(line); return lines[line - 1]; },
        getValueInRange() { throw new Error('无需读取全文'); },
        setValue() {}, pushEditOperations() {},
        applyEdits(edits) { return edits; },
      };
    };
    class Range {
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
    const createModel = (initial) => {
      let value = initial;
      let version = 1;
      return {
        getFullModelRange: () => [],
        getValueInRange: () => value,
        getValue() { return this.getValueInRange(this.getFullModelRange()); },
        getVersionId: () => version,
        setValue(text) { value = text; version++; },
        pushEditOperations() {},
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
