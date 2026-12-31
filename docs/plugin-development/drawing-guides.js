import { ui } from '../../plugins/sdk/index.mjs';
import { blockGuides } from './block-guides.js';

const events = {
  markdown: '点击草稿链接，检查回调的 value。网页示例和插件预览均不自动访问链接目标。',
  header: '点击归档，读取 actionId。异步操作期间可以重新提交页头并禁用其中的 Button。',
  section: '点添加查看操作标识。用 extra 放工具，用 children 排正文。',
  filterBar:
    '选择后用 value 更新 selected。这里筛的是预览内的数据。要过滤侧栏文件，请使用 filePresentation。',
  select: '切换选项查看 value，刷新模型时写回同一类型的值。',
  button: '点击按钮查看 payload。此结构化按钮保留对象参数，TSX 按钮则返回 value。',
  input: '修改后按回车或移开焦点，观察回传的完整内容。',
  textarea: '输入换行后按 Ctrl 或 ⌘ 加回车，观察提交值。失焦也会提交。',
  imageGallery:
    '改说明后失焦，或点击评级、添加和移除标签。观察 itemId 与 meta。网站使用内置图片，放入插件时替换为文档旁的图片。',
  empty:
    '点击下方操作查看事件。art.light 和 art.dark 可分别传 Base64 编码的 PNG、JPEG、WebP 或 AVIF 数据地址。关闭人物显示后保留文字与操作。',
};
export const drawings = Object.fromEntries(
  blockGuides.map(([title, description, block]) => [
    'block-' + block.type,
    {
      name: block.type,
      title,
      description,
      model: { blocks: [block] },
      note:
        events[block.type] ||
        '该块用于展示内容。要更新它，请修改模型并调用 api.customEditors.refreshView。先在清单声明 ui.customEditors 权限。',
      code: 'return { blocks: [' + JSON.stringify(block, null, 2) + '] }',
    },
  ]),
);

const marks = {
  todo: { label: '待确认', color: ui.palette.amber },
  done: { label: '已完成', color: ui.palette.emerald },
};
const parts = [
  { text: '读取文档', kind: 'done' },
  { text: ' → ' },
  { text: '核对变更', kind: 'todo' },
];
const { text, tokens, legend } = ui.dye(parts, marks);
drawings['block-legend'] = {
  name: 'ui.dye',
  title: '薄涂与底部图例',
  description:
    '保留代码的完整复制文本，用同一份标记表为分段和底部图例着色。只有实际出现的标记才进入图例。',
  model: { blocks: [{ type: 'codeBlock', text, tokens }], legend },
  code:
    "const marks = {\n  todo: { label: '待确认', color: ui.palette.amber },\n  done: { label: '已完成', color: ui.palette.emerald },\n}\nconst { text, tokens, legend } = ui.dye(" +
    JSON.stringify(parts, null, 2) +
    ", marks)\nreturn { blocks: [{ type: 'codeBlock', text, tokens }], legend }",
  note: '将 legend 放在模型顶层，它会停在视图底部。未识别的 kind 保留原文。单段文字也可直接用 DyeText。',
};
drawings['block-mask'] = {
  name: 'ui.mask',
  title: '过滤蒙版',
  description:
    '从同一份图库数据切换两种过滤效果。默认遮罩完全省略图片，模糊模式会读取明确指定的图片并生成小尺寸预览。',
  model: {
    blocks: [
      {
        type: 'imageGallery',
        id: 'media',
        items: [{ id: 'item', caption: '仅显示占位', ...ui.mask('已过滤') }],
      },
    ],
  },
  code: "const item = { id: 'item', ...ui.mask('已过滤') }\n// 允许客户端读取图片时才传取色源\nconst blurred = { id: 'blur', ...ui.mask('已过滤', './cover.png') }\nreturn { blocks: [{ type: 'imageGallery', id: 'media', items: [item, blurred] }] }",
  note: '遮罩只影响显示。需要保密时请省略取色源，同时清除 caption、tags 和 meta 中的敏感内容。无法取色时自动使用主题占位。',
};
drawings['block-slots'] = {
  name: 'slots',
  title: '工作台插槽',
  description:
    '选择位置，查看同一组宿主控件放在文件列表、编辑区或状态栏时的排列。点击复查按钮可以检查命令参数。',
  code: "await api.commands.register('notes.check', '复查', async (event) => {\n  console.log(event)\n})\nawait api.slots.set('notes.tools', {\n  position: 'editor.bottom',\n  items: [ui.component('Tag', { text: '草稿' }),\n    ui.component('Button', { id: 'notes.check', label: '复查' })],\n})",
  note: '这里模拟工作台位置，复用真实控件。清单需要 ui.slots，操作还需 commands。可传 documentId 限定到一个标签。',
};
drawings['block-trailing'] = {
  name: 'trailing',
  title: '文件行尾',
  description: '为同一个文件附加两个只读控件。输入关键词可观察筛选前后文件与标记的对应关系。',
  code: "await api.filePresentation.register({ id: 'notes.rows', extensions: ['mnote'] }, entries =>\n  entries.map(({ header }) => header.startsWith('@hidden') ? { hidden: true } : {\n    trailing: [ui.component('Tag', { text: '草稿' }), ui.component('TaskRing', { value: 65 })],\n  })\n)",
  note: '文件列表、项目树、最近文件和搜索结果都支持行尾组件。需要 ui.filePresentation 和清单 fileExtensions。搜索示例在浏览器中筛选内置文件名。',
};
drawings['block-highlight'] = {
  name: 'ui.highlight',
  title: '源码高亮',
  description:
    '同一个分词标记配有浅色和深色两种前景。下方色样直接读取生成的规则，可以同时对比两种主题。',
  code: "const tokenRules = [\n  ui.highlight('notes.key', 'violet', 'bold'),\n  ui.highlight('notes.value', 'teal'),\n]\nawait api.languages.register({\n  id: 'notes', extensions: ['mnote'], tokenRules,\n  monarch: { tokenizer: { root: [[/^@title/, 'notes.key'], [/.+/, 'notes.value']] } },\n})",
  note: '需要 languages 权限。这里展示规则配色，实际分词由源码编辑器的 Monarch 执行。请用自己的语言前缀，避免影响其他语言。',
};

const syntax = ui.markdown(
  [
    '### 代码复查',
    '行内公式 $x^2$，按 <kbd>Ctrl</kbd>，查看 <mark>结果</mark>。[^1]',
    '$$\na^2 + b^2 = c^2\n$$',
    '~~~tree\n复查\n  检查值 >js[1]\n~~~',
    '~~~js\nconst ready = true\n~~~',
    '<details><summary>补充说明</summary>检查状态后再提交。</details>',
    '[^1]: 点击返回正文。',
  ].join('\n\n'),
);
drawings['block-syntax'] = {
  name: 'ui.markdown',
  title: '公式、脚注与知识树',
  description:
    '使用与文档预览相同的语法插件显示 KaTeX 公式、键帽、标记文本、折叠详情和带跳转的知识树。',
  model: { blocks: [syntax] },
  code: 'return ui.markdown(' + JSON.stringify(syntax.text) + ')',
  note: '点树中的检查值跳转到第一段 JS，点击脚注在正文和说明之间跳转。桌面端还支持 mermaid 围栏。网页示例不运行脚本。',
};

/** 把绘制片段装入当前架构的文档视图或激活函数，保留用户在预览区选择的插槽位置。 */
export function drawingSource(guide, architecture, position = 'editor.bottom') {
  const js = architecture === 'js';
  const imports = js ? 'plugin' : 'Module, nestPlugin';
  const code = guide.code.replace("position: 'editor.bottom'", "position: '" + position + "'");
  const indentation = guide.model ? '    ' : '  ';
  const body = code.split('\n').map((line) => indentation + line).join('\n');
  const feature = guide.model
    ? `const preview = view({
  id: 'example.preview',
  title: '${guide.title}',
  extensions: ['mnote'],
  /** 根据当前示例生成宿主绘制模型。 */
  render() {
${body}
  },
})`
    : `/** 插件激活时向当前工作台注册功能。 */
async function setup({ api }${js ? '' : ': PluginScope'}) {
${body}
}`;
  const key = guide.model ? 'preview' : 'setup';
  const extra = guide.model ? ', view' : js ? '' : ', type PluginScope';
  const entry = js
    ? 'export default plugin(' + key + ')'
    : '@Module({ features: [' + key + '] })\nclass AppModule {}\n\nexport default nestPlugin(AppModule)';
  return `import { ${imports}, ui${extra} } from '@mokidown/sdk'\n\n${feature}\n\n${entry}`;
}
