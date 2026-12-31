import { ui } from '../../plugins/sdk/index.mjs';

const choices = [
  { label: '草稿', value: 'draft' },
  { label: '已发布', value: 'public' },
  { label: '已归档', value: 'archived', disabled: true },
];
const sizes = [
  { label: '小', value: 12 },
  { label: '中', value: 16 },
  { label: '大', value: 20 },
];
/** 将组件名和属性包装为示例节点。 */
const child = (name, props) => ui.component(name, props);
/** 为示例构建文本子节点。 */
const text = (text) => child('Text', { text });
/** 使用站点自带图片构建预览。 */
const picture = () => child('Image', { src: './brand.webp', label: 'MokiDown 标识' });

// 每个示例只定义一次。组件预览、属性表、可复制 TSX 与在线练习都从这里生成。
/** 组合组件说明、字段和交互示例。 */
function item(title, description, fields, props = {}, event = '', children) {
  return { title, description, fields: fields ? fields.split(' ') : [], props, event, children };
}
const options = 'label value options';
const selection = '选中后返回选项的 value，字符串和数字保留原类型。';
const field = 'label value placeholder disabled size';
const input = '输入时回传完整字符串，清空后得到空字符串。';
const toggle = '切换后返回布尔值，初始状态写在 checked 中。';
const color = 'label value';
export const categories = {
  智能侧栏: {
    EditorDrawer: item(
      '编辑区抽屉','将对话、差异和操作放进可收起的面板。点击标题收起，再次点击恢复。文档视图内按容器宽度排版，使用 editor.drawer 插槽时停靠在编辑区右侧。','title children',
      {title:'文档助手'},'',[child('MessageBubble',{role:'user',text:'这段文案可以再短一点吗？'}),child('MessageBubble',{role:'assistant',text:'可以直接写「保存并退出」。'}),child('Button',{id:'demo',label:'查看修改',variant:'primary',value:'review'})]),
    MessageList: item('消息列表','用作气泡和工具反馈的滚动容器。接近底部时跟随新消息，上滚阅读时保持当前位置。','label maxHeight children',
      {label:'对话记录',maxHeight:160},'',[child('MessageBubble',{role:'user',text:'概括当前章节。'}),child('MessageBubble',{role:'system',text:'已读取 3 段'}),child('MessageBubble',{role:'assistant',text:'本章说明如何注册命令并处理用户输入。'})]),
    MessageBubble: item('消息气泡','用户消息靠右，助手回复靠左，系统提示居中。可将文字和操作按钮组合在同一条回复内。','role label text children',
      {role:'assistant',label:'助手',text:'已生成修改建议。'},'',[child('Button',{id:'demo',label:'检查差异',value:'review',variant:'text'})]),
    Typewriter: item('逐字消息','每次传入完整文本。保持节点位置不变并追加内容会从已展示部分继续。系统偏好减少动效时立即显示全文。','text speed',{text:'正在整理当前段落，保留原来的小标题和代码示例。',speed:65}),
    DiffBlock: item('逐行差异','传入已经标记的多行文本。行首 + 表示新增，- 表示删除，其余为上下文。缩进放在标记后，组件只负责展示。','title text',
      {title:'src/title.ts',text:' export function title() {\n-  return "草稿"\n+  return "初稿"\n }'}),
    MessageComposer: item('消息输入框','Enter 发送，Shift + Enter 换行，中文输入法确认选词不会提交。设置 loading 可在等待回复时停止任务。','label placeholder disabled loading',
      {label:'消息',placeholder:'输入问题…',loading:false},'发送时 value 为 {type: "send", text}，停止时为 {type: "stop"}。处理后由插件更新 loading。'),
  },
  宿主绘制: {
    ScrollArea: item(
      '滚动区域',
      '在文档内部建立独立滚动区，沿用宿主滚动条。用 Tab 聚焦后可以按方向键滚动。横向内容使用 axis="x"，此时不限制高度。',
      'label maxHeight axis children',
      { label: '最近的变更', maxHeight: 100, axis: 'y' }, '',
      ['修复搜索排序', '导入配置', '创建文档', '标记重点', '切换预览', '保存草稿'].map((label, i) => child('Paragraph', { text: (i + 1) + ' · ' + label })),
    ),
    DyeText: item(
      '行内薄涂',
      '用宿主笔记的半透明笔触标出一段文字。多个分段可以组合进 Space，长代码与联动图例使用 ui.dye。',
      'text color', { text: '需要复查的段落', color: ui.palette.amber },
    ),
  },
  基础与布局: {
    Button: item(
      '按钮',
      '执行一次操作。用 variant 区分主要操作与次要操作，耗时请求期间设置 loading 避免重复提交。',
      'label text value variant icon size danger loading disabled',
      { label: '保存草稿', variant: 'primary', icon: 'SaveOutlined', value: 'draft' },
      '点击时回传 value。省略它时仍会发送 actionId。',
    ),
    Text: item(
      '行内文本',
      '在一行内显示简短字段。适合与输入框并排作为说明。设置 text 与 label 时优先显示 text。',
      'text label',
      { text: '上次保存于 09:41' },
    ),
    Paragraph: item(
      '段落',
      '独立显示一段说明。长文本按容器宽度换行，文本中的 HTML 会按普通字符串显示。',
      'text label',
      { text: '先从当前文档读取一份快照，再根据这份快照计算编辑范围。' },
    ),
    Tag: item(
      '标签',
      '用简短的词标出分类或文档类型。它只展示文本，需要点击筛选时请改用分段选择。',
      'text label',
      { text: 'Markdown' },
    ),
    Space: item(
      '间距布局',
      '按顺序排列子控件并保留间距。空间不足时可换行，或改为纵向排列。',
      'vertical wrap children',
      { wrap: true },
      '',
      [
        text('文档状态'),
        child('Tag', { text: '草稿' }),
        child('Button', { label: '保存', id: 'demo', value: 'save' }),
      ],
    ),
    Compact: item(
      '紧凑组合',
      '将输入框和操作按钮排在一起。子项各自拥有独立的 id，容器只负责布局。',
      'size children',
      { size: 'small' },
      '',
      [
        child('Input', { placeholder: '文件名', id: 'name' }),
        child('Button', { label: '查找', id: 'demo', value: 'find' }),
      ],
    ),
    FloatingSurface: item(
      '浮层表面',
      '给内容使用编辑器的浮层底色与边界。它在当前位置展示，打开、关闭与定位请交给 Popover 或 Modal。',
      'children',
      {},
      '',
      [text('当前文档已同步')],
    ),
    AppMark: item(
      '应用标识',
      '在关于页或插件说明中显示编辑器标志。宿主决定图形和尺寸。作为操作提示时还应在旁边提供可读文字。',
      '',
    ),
  },
  输入与选择: {
    Input: item(
      '单行输入',
      '输入文件名、标题等短文本。label 为无障碍名称，placeholder 在没有内容时显示。',
      field,
      { label: '文档名称', placeholder: '给文档命名' },
      input,
    ),
    Password: item(
      '密码输入',
      '仅遮挡界面文字，回调仍然收到原文。真实服务密钥请使用清单的 secret 字段。此处只输入测试数据。',
      field,
      { label: '演示口令', placeholder: '请输入测试字符' },
      '输入时回传字符串。演示场会隐藏回传的原文。',
    ),
    TextArea: item(
      '多行输入',
      '编辑有换行的内容。需要等失焦再提交时，请使用文档块 textarea。',
      field,
      { label: '备注', value: '第一行\n第二行' },
      input,
    ),
    InputNumber: item(
      '数字输入',
      '输入精确数值，或使用增减按钮。max、min 限定范围，step 控制每次增减的幅度。',
      'label value min max step disabled',
      { label: '字号', value: 16, min: 10, max: 36, step: 2 },
      '返回数值。清空输入框时可能收到 null，请单独处理。',
    ),
    AutoComplete: item(
      '自动补全',
      '输入期间提供候选值，仍允许输入未列出的字符串。若只接受固定选项，请使用 Select。',
      options + ' size disabled',
      {
        label: '文件后缀',
        value: 'md',
        options: [{ value: 'md' }, { value: 'markdown' }, { value: 'mnote' }],
      },
      '键入或选择时回传内容，清空时回传空字符串。',
    ),
    Select: item(
      '下拉选择',
      '从有限集合中选择一个值。label 提供可读名称，选项的 value 用作稳定标识。',
      options + ' size disabled',
      { label: '发布状态', value: 'draft', options: choices },
      selection,
    ),
    Switch: item(
      '开关',
      '表示立即生效的布尔设置。为没有可见文字的开关提供 label。',
      'label checked disabled size',
      { label: '自动保存', checked: true },
      toggle,
    ),
    Checkbox: item(
      '复选框',
      '表示一项独立选择，文字与方框均可点击。多个选择分别提供 id。',
      'label text checked disabled size',
      { label: '包含子目录', checked: false },
      toggle,
    ),
    Slider: item(
      '数值滑块',
      '在数值区间内拖动。选择小数时给 step 传入正的小数，离散档位使用 StepSlider。',
      'label value min max step disabled',
      { label: '不透明度', value: 65, min: 0, max: 100, step: 5 },
      '拖动或用方向键调节时回传当前数值。',
    ),
    Segmented: item(
      '分段选择',
      '选项较少时直接平铺。没有 value 时会落到第一个可用选项，已禁用项不可选择。',
      options + ' size disabled',
      { label: '发布状态', value: 'draft', options: choices },
      selection,
    ),
    SegmentedSwitch: item(
      '分段切换',
      '适合快速切换同一位置的视图。试着拖动指示块。插件可在 actions 中记录值并刷新视图。',
      options,
      {
        label: '视图',
        value: 'source',
        options: [
          { label: '源码', value: 'source' },
          { label: '预览', value: 'preview' },
        ],
      },
      selection,
    ),
    StepSlider: item(
      '分档滑块',
      '只允许在给定档位间切换。沿用分段切换控件，间隔由 options 决定，无需填写 step。',
      options,
      { label: '预览字号', value: 16, options: sizes },
      '选择「大」会回传数值 20，和数组下标无关。',
    ),
    ColoredOptionDropdown: item(
      '色点下拉框',
      '在紧凑区域显示当前选项和色点。插件接口保留 label、value 和 disabled，色点使用主题色。',
      options,
      { label: '文档状态', value: 'draft', options: choices.slice(0, 2) },
      selection,
    ),
    Tree: item(
      '树形列表',
      '使用层级数据展示目录。每个节点的 key 在整棵树中唯一。点击展开箭头查看子节点，再点击标题选择。',
      'nodes',
      {
        nodes: [
          {
            key: 'notes',
            title: '笔记',
            children: [
              { key: 'today', title: '今日安排' },
              { key: 'week', title: '周计划' },
            ],
          },
          { key: 'archive', title: '归档' },
        ],
      },
      '回传选中节点的 key。取消选择时值可能为空。',
    ),
    JsonCodeEditor: item(
      'JSON 编辑器',
      '编辑一段 JSON 源码。桌面端使用 Monaco，网页示例用轻量代码框练习修改。每次编辑都会产生文本，处理中间状态时要允许暂时不合法的 JSON。',
      'value',
      { value: '{\n  "theme": "light",\n  "fontSize": 16\n}' },
      '回传整段源码字符串。需要对象时请自行验证、解析。',
    ),
  },
  颜色与标记: {
    ColorPicker: item(
      '颜色选择器',
      '点击色块打开调色面板，也可以直接输入十六进制颜色。',
      color,
      { label: '标题颜色', value: '#4091ff' },
      '颜色变化时回传十六进制颜色字符串。',
    ),
    ColorPickerPanel: item(
      '内嵌调色面板',
      '始终展示色板和通道控件。适用于配置页，需要预留足够宽度。',
      color,
      { label: '强调色', value: '#627be9' },
      '调节时回传颜色字符串，允许透明度时可能附带透明通道。',
    ),
    NoteMarkColor: item(
      '标记颜色',
      '适合为标记配置不透明颜色。打开色点，调整后确认。按 Esc 取消本次调整。',
      color,
      { label: '批注颜色', value: '#eab75d' },
      '提交时返回选定颜色，临时拖动不写入插件状态。',
    ),
    PluginBadge: item(
      '徽标',
      '用短标签展示级别或版本。颜色为六位十六进制值，前面保留井号。',
      'text label color',
      { text: 'SDK 2', color: '#4584dc' },
    ),
    SearchHighlight: item(
      '关键词高亮',
      '在原文中高亮首个匹配结果。忽略大小写并保留原始字形。没有匹配时保留原文。',
      'text label query',
      { text: 'MokiDown 插件开发指南', query: '插件' },
    ),
  },
  弹层与反馈: {
    Alert: item(
      '行内提示',
      '在相关内容旁说明状态。用 tone 区分信息、成功、警告或错误，description 写出下一步。',
      'tone text label description',
      { tone: 'warning', text: '正文已变化', description: '请读取最新快照后再提交。' },
    ),
    Empty: item(
      '空状态',
      '列表没有结果时提供具体的下一步。description 优先于 text 和 label。',
      'description text label',
      { description: '没有匹配的笔记，试试更短的关键词。' },
    ),
    Tooltip: item(
      '悬停提示',
      '鼠标悬停时显示 title。提供子控件时以子控件作为触发内容，缺省时显示 text。',
      'title text label children',
      { text: 'UTF-16', title: '文档偏移的计量单位' },
    ),
    Popover: item(
      '点击气泡',
      '点击触发按钮展开补充内容。浮层中的子控件可绑定自己的操作。',
      'label title size disabled children',
      { label: '查看说明', title: '当前范围' },
      '',
      [text('仅处理当前打开的文件。')],
    ),
    Modal: item(
      '对话框',
      '点击按钮打开对话框。标题和按钮文字分别由 title 和 label 指定。按 Esc 或点关闭按钮退出。',
      'label title size disabled children',
      { label: '查看详情', title: '同步结果' },
      '关闭时回传 false。',
      [text('3 个文件已同步。')],
    ),
    Dropdown: item(
      '操作菜单',
      '点击展开选项。适合执行多个动作中的一个。若要持续显示当前选择，请使用 Select。',
      'label title size disabled options',
      {
        label: '导出',
        options: [
          { label: 'Markdown', value: 'md' },
          { label: '纯文本', value: 'txt' },
        ],
      },
      '点击菜单项后回传该项的 value。',
    ),
    TaskRing: item(
      '进度环',
      '展示百分比。省略 value 时显示不确定进度，已知数值限制在 0 到 100 之间。',
      'value',
      { value: 68 },
    ),
    TaskStatusIndicator: item(
      '任务入口',
      '把进度环和任务名称合并成一个入口。下载或安装阶段显示进度，其余阶段显示任务图标。',
      'label stage value',
      { label: '下载字典', stage: 'downloading', value: 48 },
      '点击时回传 value，适合在操作中展开任务详情。',
    ),
  },
  图片: {
    Image: item(
      '图片',
      '显示单张图片，label 描述图片内容。桌面端相对路径按文档目录解析。此处示例使用站点同目录的图片。',
      'src label',
      { src: './brand.webp', label: 'MokiDown 标识' },
    ),
    PreviewGroup: item(
      '图片预览组',
      '让多张图片共用预览器。点击其中一张，再用上一张或下一张切换。示例中的第二张图片使用应用图标。',
      'children',
      {},
      '',
      [picture(), child('Image', { src: './app-icon.png', label: '应用图标' })],
    ),
  },
};
export const guides = Object.assign({}, ...Object.values(categories));
/** 按组件名选择可操作的示例数据。 */
export function sample(name) {
  const d = guides[name];
  return ui.component(name, { ...d.props, ...(d.event ? { id: 'demo' } : {}) }, d.children);
}
/** 递归生成带缩进的组件标记。 */
export function markup(node, indent = '') {
  const tag = node.component[0].toLowerCase() + node.component.slice(1);
  const fields = Object.entries({ ...(node.id ? { id: node.id } : {}), ...node.props }).map(
    ([key, value]) =>
      typeof value === 'string' && !/[\n"<&]/.test(value)
        ? key + '=' + JSON.stringify(value)
        : key + '={' + JSON.stringify(value) + '}',
  );
  const attributes = fields.length
    ? fields.join(' ').length > 64
      ? '\n' + fields.map((f) => indent + '  ' + f).join('\n') + '\n' + indent
      : ' ' + fields.join(' ')
    : '';
  const open = indent + '<' + tag + attributes;
  if (!node.children) return open + ' />';
  return (
    open +
    '>\n' +
    node.children.map((child) => markup(child, indent + '  ')).join('\n') +
    '\n' +
    indent +
    '</' +
    tag +
    '>'
  );
}

/** 拼装可复制的完整插件示例。 */
export function exampleCode(name, architecture = 'di') {
  const { title, event } = guides[name];
  const node = sample(name);
  const source = markup(node);
  const hasAction = event || node.children?.some((child) => child.id);
  const scope = architecture === 'js' ? '{ api }' : '_scope';
  const preview = `view({
  id: 'example.preview',
  title: '${title}',
  extensions: ['mnote'],
  /** 生成当前示例的宿主控件树。 */
  render() {
    return (
${source
  .split('\n')
  .map((line) => '      ' + line)
  .join('\n')}
    )
  },${
    hasAction
      ? '\n  actions: {\n' +
        [node, ...(node.children || [])]
          .filter((item) => item.id)
          .map(
            (item) =>
              '    /** ' + (name === 'Password' ? '只通知输入已变更，避免回显密码。' : '用通知显示控件回传的值。') + ' */\n    ' +
              item.id +
              '(' + scope + ', { value }) {\n      return api.notifications.show(' +
              (name === 'Password' ? "'输入已更新'" : 'String(value)') +
              ')\n    },',
          )
          .join('\n') +
        '\n  },'
      : ''
  }
})`;
  if (architecture === 'js')
    return "import { plugin, view } from '@mokidown/sdk'\n\nexport default plugin(" + preview + ")";
  const dependencies = hasAction ? ', Inject, PLUGIN_API, type PluginApi' : '';
  const injection = hasAction
    ? '  /** 使用本次激活的通知客户端。 */\n  constructor(@Inject(PLUGIN_API) private readonly api: PluginApi) {}\n\n'
    : '';
  const binding = hasAction ? '    const api = this.api\n' : '';
  return `import { Controller, Module, nestPlugin, view${dependencies} } from '@mokidown/sdk'

@Controller()
class PreviewController {
${injection}  /** 激活控制器时注册文档视图。 */
  features() {
${binding}    return [
${preview.split('\n').map((line) => '      ' + line).join('\n')}
    ]
  }
}

@Module({ controllers: [PreviewController] })
class AppModule {}

export default nestPlugin(AppModule)`;
}
