/** 颜色引用仅携带名称，具体色值由正在运行的编辑器解析。 */
export const palette = Object.freeze(
  Object.fromEntries(
    [
      'black',
      'white',
      'red',
      'crimson',
      'coral',
      'tomato',
      'amber',
      'orange',
      'gold',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'aqua',
      'sky',
      'blue',
      'royalblue',
      'navy',
      'indigo',
      'purple',
      'violet',
      'magenta',
      'fuchsia',
      'pink',
      'hotpink',
      'rose',
      'brown',
      'gray',
      'grey',
      'silver',
    ].map((name) => [name, name]),
  ),
);

/** 为分词标记指定宿主语法色角色和可选字形。 */
export function highlight(token, role, fontStyle) {
  return { token, role, ...(fontStyle && { fontStyle }) };
}

/** 保留所有文本与空白，按色表的声明顺序为本次实际使用的标记生成图例。 */
export function dye(parts, marks) {
  const used = new Set();
  const tokens = parts.map(({ text, kind }) => {
    const mark = kind && Object.hasOwn(marks, kind) && marks[kind];
    if (!text || !mark || typeof mark.color !== 'string' || !mark.color) return { text };
    used.add(kind);
    return { text, dye: mark.color };
  });
  const legend = Object.entries(marks)
    .filter(([key]) => used.has(key))
    .map(([, mark]) => mark);
  return { text: tokens.map(({ text }) => text).join(''), tokens, legend };
}

/** 构造可带主题插图与操作区的宿主空状态。 */
export function empty(description, { title, art, actions } = {}) {
  return { type: 'empty', description, title, art, actions };
}

/** 覆盖图库条目的原图地址，只在调用方明确传入取色源时生成模糊预览。 */
export function mask(label, source) {
  if (typeof label !== 'string' || !label.trim()) throw new TypeError('Missing mask label');
  return { src: '', redactedLabel: label, redactedColorSource: source };
}
