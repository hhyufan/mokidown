import { describe, expect, it } from 'vitest';
import { createBase64Model, createBase64Projection, sourceModelRange, sourceModelValue } from './monacoBase64Projection';

const image = `data:image/png;base64,${'ABCD'.repeat(300000)}`;

describe('Base64 model projection', () => {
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
