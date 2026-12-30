// 与 PluginUiBlock 的校验共用示例。每个示例可放入 render 返回的 blocks 数组中。
export const blockGuides = [
  ['原生排版', 'text 支持标题、链接、引用、列表、任务和 GFM 表格。沿用当前 Markdown 预览样式。链接只发送操作，图片按文档路径解析，原始 HTML 经过净化。', {
    type: 'markdown', linkActionId: 'open',
    text: '### 复查记录\n\n> 从 [草稿](draft.mnote) 提取的统计。\n\n| 项目 | 数量 |\n| --- | ---: |\n| **待办** | 3 |\n| 已完成 | 7 |\n\n- [x] 核对链接',
  }],
  [
    '标题',
    '用 level 指定 1、2、3 级标题。封面可将 align 设为 center，文档状态可附在 badge 中。',
    { type: 'heading', level: 2, text: '本周更新', align:'center', badge: {text:'已审阅', color:'#10b981'} },
  ],
  [
    '页头',
    '把标题、标签和常用操作放在同一行。tags 中每个标签有自己的 text 和可选 color，controls 接收一个块数组。',
    {
      type: 'header',
      title: '读书笔记',
      tags: [{ text: '待整理' }],
      controls: [{ type: 'button', id: 'archive', label: '归档' }],
    },
  ],
  [
    '提示',
    '用 message 说明发生了什么。tone 可选 info、success、warning、error。比如文档过期时，应说明如何取得新内容。',
    { type: 'alert', tone: 'warning', message: '正文已经变化，请刷新摘要。' },
  ],
  [
    '引文',
    '用 text 保留引文正文。原文需要分行时开启 multiline。',
    { type: 'quote', text: '第一行\n第二行', multiline: true },
  ],
  [
    '分区',
    '把内容放进 children。标题右侧的短标记放在 badge，操作控件放在 extra。分区内的按钮仍通过各自的 id 触发回调。',
    {
      type: 'section',
      title: '关联文档',
      badge: '1',
      extra: [{ type: 'button', id: 'add', label: '添加' }],
      children: [{ type: 'quote', text: '开发日志' }],
    },
  ],
  [
    '代码块',
    'text 是复制时的完整源码，language 决定语言标记和宿主 Prism 语法高亮。自定义高亮时传 tokens，每个片段包含 text 和可选的 dye。将 copyable 设为 false 可隐藏复制按钮。',
    { type: 'codeBlock', language: 'ts', text: 'const count = 1', copyable: true },
  ],
  [
    '行内代码',
    'items 里的每条字符串单独展示，适合列出命令名或字段名。多行源码请使用 codeBlock。',
    { type: 'inlineCodes', items: ['editor.read', 'editor.write'] },
  ],
  [
    '标签列表',
    '每项都有 label，可选 color。标签只用于展示，要让用户点选分类时改用 filterBar。',
    { type: 'tagList', items: [{ label: '教程', color: '#397bea' }, { label: 'SDK' }] },
  ],
  [
    '筛选栏',
    'selected 指向当前选项的 value，count 可展示各分类数量。选择时收到新的字符串值，修改插件状态后刷新视图，回写 selected。',
    {
      type: 'filterBar',
      id: 'filter',
      selected: 'all',
      options: [
        { label: '全部', value: 'all', count: 8 },
        { label: '未读', value: 'new', count: 2 },
      ],
    },
  ],
  [
    '选择器',
    'value 和选项值保持同一类型，数字 1 与字符串 “1” 是两个值。用户选择后，actions.sort 从第二个参数的 value 读取选项。',
    {
      type: 'select',
      id: 'sort',
      label: '排序',
      value: 'time',
      options: [
        { label: '时间', value: 'time' },
        { label: '标题', value: 'title' },
      ],
    },
  ],
  [
    '操作按钮',
    'id 决定调用哪个操作。可以把关联记录的编号放入 payload。variant 支持 primary、default、text、danger。和 TSX 的 Button 组件不同，这里的附加数据在 payload 中。',
    {
      type: 'button',
      id: 'archive',
      label: '归档',
      variant: 'primary',
      payload: { noteId: 'note-1' },
    },
  ],
  [
    '单行编辑',
    'value 是初始文本。失焦或回车提交一次，actions.rename 读取 value 并写回记录。需要逐字响应时可使用 Input 组件。',
    { type: 'input', id: 'rename', label: '文件名', value: '周报', placeholder: '输入文件名' },
  ],
  [
    '多行编辑',
    'rows 控制可见行数。回车换行，Ctrl 或 ⌘ 加回车提交。回调中的 value 包含所有换行。',
    {
      type: 'textarea',
      id: 'summary',
      label: '摘要',
      value: '',
      rows: 4,
      placeholder: '记录本周完成的事',
    },
  ],
  [
    '图库',
    '给每张图设置唯一 id 和 src。captionActionId、ratingActionId、tagAddActionId、tagRemoveActionId、deleteActionId 分别指定说明、评级、标签和删除操作。回调通过 itemId 和 meta 定位图片。dropActionId 接收拖入或粘贴的图片，每个文件最多 16 MiB。',
    {
      type: 'imageGallery',
      id: 'images',
      items: [{ id: 'cover', src: './brand.webp', caption: '封面', rating: 'A', ratingOptions: [{label: '公开', value: 'A'}, {label:'归档', value:'B'}], tags: ['插图'], meta: { page: 1 } }],
      captionActionId: 'renameCover', ratingActionId: 'rate', tagAddActionId: 'addTag', tagRemoveActionId:'removeTag',
    },
  ],
  [
    '空状态',
    'description 解释为什么没有内容。可用 title 提供标题，art 提供深浅色插图，actions 放置下一步操作。',
    {
      type: 'empty',
      title: '暂无收藏',
      description: '为当前笔记加星，即可在这里找到它。',
      actions: [{ type: 'button', id: 'star', label: '收藏当前笔记' }],
    },
  ],
];
