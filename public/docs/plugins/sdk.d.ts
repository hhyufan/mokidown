/** 取消一次订阅或请求注销一次注册。可重复调用，旧的清理函数不会移除同名的新注册。 */
export type Unsubscribe = () => void;

/** 插件停用时调用的清理函数。请同步释放定时器和监听器，宿主不会等待返回的 Promise。 */
export type PluginCleanup = () => unknown;

/** 宿主当前实际使用的明暗主题，可用于选择插件插图和配色。 */
export type PluginTheme = 'light' | 'dark';

/** 接收一次事件的载荷。回调可异步执行，多次触发可能并发，返回值不会发给宿主。 */
export type PluginListener<T> = (event: T) => unknown;

/** 提示、状态栏和任务使用的语义色，由宿主按当前主题配色。 */
export type Tone = 'info' | 'success' | 'warning' | 'error';

/** 已打开文档的正文快照，包含调用时尚未保存的编辑。后续写入须同时传入该快照的 id 和 checksum。 */
export interface PluginDocument {
  /** 本次打开的标签标识。异步处理期间即使用户切换标签，也应继续使用这个标识。 */
  id: string;
  /** 文件路径，尚未绑定文件时为 null。 */
  path: string | null;
  name: string;
  content: string;
  /** 正文快照的 SHA-256 十六进制校验值。编辑后应改用新值，不能用磁盘版本代替。 */
  checksum: string;
  /** 宿主记录的文件扩展名，未知时为空字符串，不一定等于 Monaco 语言标识。 */
  language: string;
}

/** 对同一份原文执行的替换。偏移从 0 开始，按 JavaScript 字符串的 UTF-16 码元计数，包含起点、不含终点。 */
export interface TextEdit {
  /** 替换起点。可直接使用原文中匹配片段的 index。 */
  from: number;
  /** 原文中的结束位置。与 from 相等时在该位置插入文本。 */
  to: number;
  /** 替换内容。传入空字符串可删除指定范围。 */
  text: string;
}

/** 状态栏或对比视图的命令动作。单组最多 256 项，任一项无效会拒绝整组。 */
export interface StatusAction {
  /** 组内唯一的操作标识。与 command 一样，须以英文字母或数字开头，只含英文字母、数字、点或短横线，长度为 2 至 81。 */
  id: string;
  /** 显示给用户的非空标题，最长 80 个 UTF-16 码元。 */
  title: string;
  /** 本插件通过 commands.register 注册的命令标识。 */
  command: string;
  /** 可序列化为 JSON 的参数。整组参数编码为 UTF-8 后合计不得超过 128 KiB。 */
  args?: unknown;
  /** 动作分组名称，最长 240 个 UTF-16 码元。 */
  group?: string;
  disabled?: boolean;
}

/** 编辑器底部的状态项。用相同标识再次调用 statusBar.set 可替换显示内容及操作。 */
export interface StatusItem {
  /** 常驻文字，宿主保留前 80 个 UTF-16 码元。 */
  text: string;
  /** 悬停提示，省略时沿用 text。 */
  title?: string;
  /** 点击状态项时交给本插件的命令，需另行注册。 */
  command?: string;
  /** 静态 SVG 源码，校验规则与文件图标一致。 */
  icon?: string;
  tone?: Tone;
  /** 忙碌时显示进度动画，暂时代替静态图标。 */
  busy?: boolean;
  /** 附加的命令操作，按数组顺序提供给用户。 */
  actions?: StatusAction[];
  /** 仅在该标签处于活动状态时显示。省略后在所有标签下显示。 */
  documentId?: string;
  /** 默认命令的参数，必须能通过消息端口传输。 */
  args?: unknown;
}

/** 按标签顺序列出的文档元信息，不包含正文。需要文本和校验值时用 id 调用 editor.getDocument。 */
export interface DocumentInfo {
  id: string;
  path: string | null;
  name: string;
  /** 相对于插件工作区的路径，分隔符为 /。未配置工作区、文档无路径或在工作区外时为 null。 */
  relativePath: string | null;
  active: boolean;
  /** 标签是否有未保存的修改。写入前仍应校验正文快照。 */
  modified: boolean;
}

/** 按扩展名或路径匹配文件的静态图标或标记。文件列表使用首个命中的同类规则。 */
export interface FileDecoration {
  /** 不带前导点的扩展名。宿主转为小写，最多使用 32 个。 */
  extensions?: string[];
  /** 完整路径或按目录边界匹配的路径后缀。建议沿用目标文件的大小写。 */
  paths?: string[];
  /** 静态 SVG 源码，最长 4096 个 UTF-16 码元。含外部引用、脚本或不支持的元素和属性会被拒绝。 */
  svg: string;
  /** 文件标记的悬停说明。 */
  title?: string;
}

/** 动态文件展示或 UI 标题使用的文本徽章。文字为空或颜色格式不合法时宿主忽略该徽章。 */
export interface PluginBadge {
  /** 去除首尾空白后最多显示 32 个 UTF-16 码元。 */
  text: string;
  /** 宿主色名或带井号的六位十六进制颜色，例如 ui.palette.blue。 */
  color: string;
  /** 可选的短标记，最多 3 个 UTF-16 码元。 */
  mark?: string;
  /** 最多两个 Unicode 码点的上标文字。 */
  superscript?: string;
}

/** 搜索结果传给文件展示提供者的匹配信息。普通文件浏览时不会附带此对象。 */
export interface PluginFilePresentationSearch {
  query: string;
  /** files 按名称或路径查找文件，content 在正文中查找。 */
  mode: 'files' | 'content';
  caseSensitive: boolean;
  /** 是否按文件名或路径命中。为 false 时可结合文件头或匹配行判断展示方式。 */
  matchedByName?: boolean;
  /** 正文命中位置附近的文本摘要，长行可能被截断。 */
  matchedLine?: string;
  /** 正文匹配的行号，从 1 开始。 */
  lineNumber?: number;
}

/** 一次文件展示查询中的单个条目。插件按数组下标返回结果，无需按文件名去重。 */
export interface PluginFilePresentationEntry {
  name: string;
  /** 文件开头最多 4 KiB 的文本。已打开的文件优先读取编辑缓冲区，读取失败时为空字符串。 */
  header: string;
  search?: PluginFilePresentationSearch;
}

/** 单个文件的展示决定，仅影响当前列表，不改动磁盘文件。 */
export interface PluginFilePresentationResult {
  badge?: PluginBadge;
  /** 文件名右侧最多两个只读组件，支持 Text、Tag、PluginBadge、TaskRing。有效时优先于 badge。 */
  trailing?: UiComponentBlock[];
  /** 设为 true 时从结果中隐藏该项，徽章也不会显示。 */
  hidden?: boolean;
}

/** 侧栏时间线和版本弹窗共用的版本条目。侧栏只保留元信息，弹窗还可携带用于对比的正文。 */
export interface VersionItem {
  /** 该历史版本当时的文件名，供对比栏独立识别文件类型。 */
  originalName?: string;
  /** 选择事件携带的版本标识。弹窗保留前 128 个 UTF-16 码元，侧栏保留前 160 个，截断后仍应唯一。 */
  id: string;
  /** 未提供时间戳时显示的版本名。 */
  label: string;
  /** 未提供 bytes 时显示的补充信息。 */
  meta?: string;
  /** 可选的整数版本号。宿主只保留 JavaScript 安全整数。 */
  rev?: number;
  /** Unix 时间戳，单位为毫秒。有值时列表优先显示格式化时间。 */
  timestamp?: number;
  /** 版本正文的字节数，提供时优先于 meta 显示。 */
  bytes?: number;
  /** 为恢复操作生成的版本显示回退标记。 */
  restored?: boolean;
  /** 仅用于 editor.showVersions。用户选中时，宿主用此文本打开与当前文档的对比。 */
  content?: string;
  /** 由版本弹窗进入对比时使用的应用按钮文字。 */
  actionLabel?: string;
  /** 为版本弹窗打开的对比指定下载图标。 */
  applyIcon?: 'cloud-download';
}

/** 绑定到文档路径的侧栏版本源。相同插件再次提交同一路径时替换整份列表。 */
export interface VersionSource {
  /** 完整文档路径或路径后缀。移除来源时应传入相同字符串。 */
  path: string;
  title?: string;
  emptyText?: string;
  /** 按显示顺序提供，宿主最多保留前 100 个版本。 */
  items: VersionItem[];
}

/** 宿主返回的会话快照。可用能力由宿主版本和当前插件权限共同决定，可能与打包时的 SDK 不同。 */
export interface PluginContext {
  /** 用户配置的服务地址，未配置时为空字符串。调用 net.request 时只需提供相对服务目录的路径。 */
  endpoint: string;
  /** 是否已选择工作区，不含本机目录名。 */
  workspace: boolean;
  /** 工作区路径的稳定摘要，可用于区分各工作区的插件数据。请先用 workspace 判断是否已配置。 */
  workspaceId: string;
  /** 早期宿主使用的协议版本字段。新插件应读取 apiVersion。 */
  version?: 1;
  /** 消息协议版本。SDK 2 仍使用 API 1。 */
  apiVersion: 1;
  /** 宿主实现的 SDK 版本。插件打包时的版本见 PluginApi.sdkVersion。 */
  sdkVersion: string;
  /** 当前可用的能力名称，例如 editor.selection。 */
  capabilities: string[];
  /** 当前插件清单声明的权限名称，例如 editor.read。 */
  permissions: string[];
  theme: PluginTheme;
  /** 是否由本地开发会话加载。 */
  development: boolean;
}

/** 源码编辑器的选区快照。from、to 与 TextEdit 的 UTF-16 半开区间一致，二者相等时表示光标。 */
export interface PluginSelection {
  documentId: string;
  from: number;
  to: number;
  /** 当前选中的原文，光标未选中文字时为空字符串。 */
  text: string;
  /** 整篇正文的校验值，供 setSelection 或 applyEdits 检查快照是否过期。 */
  checksum: string;
}

/** Monaco 词法配色规则。可为不同主题分别设置前景色，并用 foreground 指定通用颜色。 */
export interface LanguageTokenRule {
  /** 分词器产生的标记名称，建议使用语言专属名称以免匹配其他语言。 */
  token: string;
  /** 宿主语法色名，优先于固定前景色。 */
  role?: HighlightColor;
  /** 默认十六进制前景色，可带前导井号。 */
  foreground?: string;
  lightForeground?: string;
  darkForeground?: string;
  /** Monaco 支持的字形样式，例如 italic 或 bold。 */
  fontStyle?: string;
}

/** 可序列化的 Monaco Monarch 分词器定义。SDK 会保留嵌套正则表达式的模式和标志。 */
export interface MonarchTokenizer {
  [key: string]: unknown;
  defaultToken?: string;
  ignoreCase?: boolean;
  /** 按状态名组织的规则列表，一般从 root 状态开始匹配。 */
  tokenizer: Record<string, unknown[]>;
}

/** 交给 Monaco 的语言编辑配置，用于注释、括号配对、自动闭合和代码折叠。 */
export interface LanguageConfigurationSpec {
  comments?: { lineComment?: string; blockComment?: [string, string] };
  brackets?: [string, string][];
  autoClosingPairs?: Array<{ open: string; close: string }>;
  /** 选中文字后键入开符号时，用对应符号包围选区。 */
  surroundingPairs?: Array<{ open: string; close: string }>;
  folding?: { offSide?: boolean; markers?: { start: string | RegExp; end: string | RegExp } };
}

/** 宿主为自定义源码语言提供的可选编辑行为。未启用的特性保持默认行为。 */
export interface PluginLanguageFeatures {
  /** 粘贴图片时插入 Markdown 图片语法，关闭时只插入地址。 */
  markdownImages?: boolean;
  /** 在源码编辑器中折叠内嵌图片的长 Base64 内容，原文保留完整数据。 */
  base64Fold?: boolean;
  /** 启用 Markdown 图片语法后附加到替代文字的内容，有文件名时用竖线分隔，最多取 80 个 UTF-16 码元。 */
  imagePasteAlt?: string;
}

/** 自定义源码语言及其分词、配色和编辑行为。序列化后的语言定义长度上限为 262144 个 UTF-16 码元。 */
export interface PluginLanguageDefinition {
  /** 语言标识，长度为 2 至 61。以英文字母或数字开头，仅含英文字母、数字、点和短横线。 */
  id: string;
  /** 至少一个有效扩展名。去除前导点后须为 1 至 16 个英文字母或数字，最多保留 32 个。 */
  extensions: string[];
  /** 语言别名，最多保留 16 个，每个取前 40 个 UTF-16 码元。 */
  aliases?: string[];
  features?: PluginLanguageFeatures;
  configuration?: LanguageConfigurationSpec;
  monarch?: MonarchTokenizer;
  /** 按顺序应用的词法主题规则，最多保留 200 条。 */
  tokenRules?: LanguageTokenRule[];
}

/** 自定义 UI 视图底部的颜色图例。请让 color 和代码片段的 dye 使用相同色值。 */
export interface PluginDyeLegendItem {
  color: string;
  label: string;
}

/** 空状态随明暗主题切换的插图。使用 Base64 编码的 PNG、WebP、AVIF 或 JPEG 图片数据地址。 */
export interface PluginThemedArt {
  light: string;
  dark: string;
}

/** 可传给 ui.component 的宿主控件名称。使用标明的大小写，未知名称会触发 TypeError。 */
export type UiComponentName =
  | 'EditorDrawer'
  | 'MessageList'
  | 'MessageBubble'
  | 'Typewriter'
  | 'DiffBlock'
  | 'MessageComposer'
  | 'Alert'
  | 'AppMark'
  | 'AutoComplete'
  | 'Button'
  | 'Checkbox'
  | 'ColorPicker'
  | 'ColorPickerPanel'
  | 'ColoredOptionDropdown'
  | 'Compact'
  | 'Dropdown'
  | 'DyeText'
  | 'Empty'
  | 'FloatingSurface'
  | 'Image'
  | 'Input'
  | 'InputNumber'
  | 'JsonCodeEditor'
  | 'Modal'
  | 'NoteMarkColor'
  | 'Paragraph'
  | 'Password'
  | 'PluginBadge'
  | 'Popover'
  | 'PreviewGroup'
  | 'ScrollArea'
  | 'SearchHighlight'
  | 'Segmented'
  | 'SegmentedSwitch'
  | 'Select'
  | 'Slider'
  | 'Space'
  | 'StepSlider'
  | 'Switch'
  | 'Tag'
  | 'TaskRing'
  | 'TaskStatusIndicator'
  | 'Text'
  | 'TextArea'
  | 'Tooltip'
  | 'Tree';

/** Tree 的可序列化节点。根节点深度为 0，超过 32 层的后代会被忽略。 */
export interface UiTreeNode {
  /** 树内唯一的字符串或有限数值。选择节点时作为 uiAction.value 返回。 */
  key: string | number;
  /** 节点显示文字，省略时显示 key。 */
  title?: string;
  children?: UiTreeNode[];
}

/** 各类宿主组件可识别的属性集合。每个组件只读取适用字段，使用纯数据描述内容和操作。 */
export interface UiComponentProps {
  /** 消息气泡的作者类型，默认为助手。 */
  role?: 'assistant' | 'user' | 'system';
  /** 每字素间隔毫秒数，范围 10 到 500，默认 36。 */
  speed?: number;
  /** 非空的操作标识，在 uiAction.actionId 中返回。更新输入控件时保持标识和层级稳定，以保留焦点。 */
  id?: string;
  /** 按钮文字、表单的无障碍名称或图片的替代文字。 */
  label?: string;
  /** 用于显示的纯文本，省略时通常使用 label。 */
  text?: string;
  /** 提示、弹出层或对话框的标题。 */
  title?: string;
  /** Alert 的补充说明或 Empty 的空状态文案。 */
  description?: string;
  placeholder?: string;
  /** 输入框或选择器的当前值。Button 点击时回传该值，进度组件将它解释为百分比。 */
  value?: string | number;
  /** Switch 和 Checkbox 的选中状态，交互后通过 uiAction.value 返回布尔值。 */
  checked?: boolean;
  disabled?: boolean;
  /** 让 Button 显示加载状态。 */
  loading?: boolean;
  danger?: boolean;
  /** Alert 的提示类型，默认为 info。 */
  tone?: Tone;
  /** Button 的外观，危险操作可另设 danger。 */
  variant?: 'default' | 'primary' | 'text' | 'link';
  size?: 'small' | 'medium';
  /** 允许 Space 容器中的子项换行。 */
  wrap?: boolean;
  /** 设为 true 时 Space 纵向排列子项。 */
  vertical?: boolean;
  min?: number;
  max?: number;
  /** Slider 和 InputNumber 的正数步长，缺省或无效时取 1。 */
  step?: number;
  /** 宿主已注册的按钮图标名称，例如 SaveOutlined。未知名称会被忽略。 */
  icon?: string;
  /** Image 的图片地址。本地相对路径按当前文档位置解析。 */
  src?: string;
  /** ScrollArea 的最大高度，单位为像素，默认 240，范围 48 到 1200。 */
  maxHeight?: number;
  /** ScrollArea 的滚动方向，默认纵向。 */
  axis?: 'x' | 'y' | 'both';
  /** PluginBadge 与 DyeText 支持宿主色名或 #RRGGBB。 */
  color?: string;
  /** SearchHighlight 要在 text 中标出的查询词。 */
  query?: string;
  /** TaskStatusIndicator 的阶段名称，例如 downloading 或 installing。 */
  stage?: string;
  /** 用于选择器、分段控件或菜单。缺少有效 value 的选项会被跳过，省略 label 时显示 value。 */
  options?: Array<{ value: string | number; label?: string; disabled?: boolean }>;
  /** Tree 的根节点列表。 */
  nodes?: UiTreeNode[];
}

/** 由 ui.component 创建的组件节点。宿主根据 component 选择控件并过滤属性。 */
export interface UiComponentBlock {
  type: 'component';
  component: UiComponentName;
  /** 从创建时的 props.id 提取的操作标识。手写节点时应放在节点顶层。 */
  id?: string;
  props?: Omit<UiComponentProps, 'id'>;
  /** 由容器、浮层或图片预览组等支持嵌套的控件递归渲染。 */
  children?: PluginUiBlock[];
}

/** 宿主 Markdown 解析结果中的 mdast 节点。按 type 缩小范围后读取其他语法专属字段。 */
export interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  position?: {
    start: { line: number; column: number; offset: number };
    end: { line: number; column: number; offset: number };
  };
  [key: string]: unknown;
}

/** 与宿主大纲、折叠、知识树定位共用的结构分析结果。 */
export interface MarkdownAnalysis {
  blocks: MarkdownNode[];
  outline: Array<{
    type: string;
    text: string;
    line: number;
    level: number;
    [key: string]: unknown;
  }>;
  folds: Array<{ kind: string; start: number; end: number }>;
  fences: Array<{ language: string; line: number; source: string }>;
}

/** 宿主预设的浅色和深色语法配对。 */
export type HighlightColor =
  | 'indigo'
  | 'teal'
  | 'red'
  | 'sky'
  | 'violet'
  | 'iris'
  | 'cyan'
  | 'blue'
  | 'amber'
  | 'pink'
  | 'gold'
  | 'brown'
  | 'rose'
  | 'yellow'
  | 'ochre'
  | 'purple'
  | 'emerald'
  | 'slate'
  | 'lavender'
  | 'gray'
  | 'green'
  | 'orange';

/** 在工作台指定位置追加一组紧凑控件。控件 id 对应本插件注册的命令。 */
export interface PluginSlot {
  position:
    | 'editor.drawer'
    | 'explorer.top'
    | 'editor.top'
    | 'editor.bottom'
    | 'status.left'
    | 'status.right';
  /** 限定到指定的活动文档，关闭文档后自动移除。 */
  documentId?: string;
  /** editor.drawer 接收单个 EditorDrawer 组件树。其他位置最多六个平铺控件，支持 Text、Tag、DyeText、PluginBadge、TaskRing、Button、Switch、Select 和 Segmented。 */
  items: UiComponentBlock[];
}

/** 构建声明式 UI 的工具，与激活时收到的 sdk.ui 相同。只构造数据，提交视图模型后才显示。 */
export const ui: {
  /** 薄涂、徽章与选项共用的宿主颜色名称，渲染时解析。 */
  readonly palette: Readonly<
    Record<
      | 'black'
      | 'white'
      | 'red'
      | 'crimson'
      | 'coral'
      | 'tomato'
      | 'amber'
      | 'orange'
      | 'gold'
      | 'yellow'
      | 'lime'
      | 'green'
      | 'emerald'
      | 'teal'
      | 'cyan'
      | 'aqua'
      | 'sky'
      | 'blue'
      | 'royalblue'
      | 'navy'
      | 'indigo'
      | 'purple'
      | 'violet'
      | 'magenta'
      | 'fuchsia'
      | 'pink'
      | 'hotpink'
      | 'rose'
      | 'brown'
      | 'gray'
      | 'grey'
      | 'silver',
      string
    >
  >;
  /** 为语言分词标记构造一条浅深主题配色规则。具体色值由宿主解析。 */
  highlight(token: string, color: HighlightColor, fontStyle?: string): LanguageTokenRule;
  /** 将有序文本片段转换为代码块的文本和薄涂标记，按色表顺序返回已用图例，未匹配的片段保留原文。 */
  dye(
    parts: ReadonlyArray<{ text: string; kind?: string }>,
    marks: Record<string, PluginDyeLegendItem>,
  ): { text: string; tokens: Array<{ text: string; dye?: string }>; legend: PluginDyeLegendItem[] };
  /** 生成可带双主题插图和操作按钮的空状态块。 */
  empty(
    description: string,
    options?: { title?: string; art?: PluginThemedArt; actions?: PluginUiBlock[] },
  ): Extract<PluginUiBlock, { type: 'empty' }>;
  /** 生成图库遮罩字段，清空 src。省略 source 时不加载图片，指定时仅显示模糊缩略图。 */
  mask(
    label: string,
    source?: string,
  ): { src: ''; redactedLabel: string; redactedColorSource?: string };
  /** 使用宿主预览的 Markdown 语法和当前样式渲染只读内容。普通链接可回传地址，代码不会执行。 */
  markdown(
    text: string,
    options?: { linkActionId?: string },
  ): Extract<PluginUiBlock, { type: 'markdown' }>;
  /** 当前 SDK 认识的控件名，只读。实际可用的控件还取决于宿主版本。 */
  readonly components: readonly UiComponentName[];
  /** 创建组件节点，将 props.id 提升为节点的 id。名称未知时同步抛出 TypeError。 */
  component(
    name: UiComponentName,
    props?: UiComponentProps,
    children?: PluginUiBlock[],
  ): UiComponentBlock;
};

/** 宿主可渲染的界面块。用 type 区分各类布局和交互，嵌套内容也须可通过消息端口传递。 */
export type PluginUiBlock =
  | UiComponentBlock
  | { type: 'markdown'; text: string; linkActionId?: string }
  | { type: 'heading'; level?: 1 | 2 | 3; text: string; align?: 'center'; badge?: PluginBadge }
  | {
      type: 'header';
      title: string;
      /** 显示在页头的短标签，可为每个标签单独配色。 */
      tags?: Array<{ text: string; color?: string }>;
      /** 页头操作区，可放置按钮、选择器等界面块。 */
      controls?: PluginUiBlock[];
    }
  | { type: 'alert'; tone?: Tone; message: string }
  | { type: 'quote'; text: string; multiline?: boolean }
  | {
      type: 'section';
      title: string;
      /** 显示在分区标题旁的短标记。 */
      badge?: string;
      /** 与分区标题同排的附加控件。 */
      extra?: PluginUiBlock[];
      children: PluginUiBlock[];
    }
  | {
      type: 'codeBlock';
      id?: string;
      title?: string;
      /** 可复制的完整源码。提供 tokens 时仍用此字段作为复制内容。 */
      text: string;
      /** 代码块的语言标识，用作语言标签。 */
      language?: string;
      /** 默认显示复制入口，设为 false 可隐藏。 */
      copyable?: boolean;
      /** 按顺序拼接的显示片段，可用 dye 标色。非空时优先于 text 渲染。 */
      tokens?: Array<{ text: string; dye?: string }>;
    }
  | { type: 'inlineCodes'; items: string[] }
  | { type: 'tagList'; items: Array<{ label: string; color?: string }> }
  | {
      /** 受控筛选栏。选择后通过当前 id 发送选项的 value，由插件更新 selected。 */
      type: 'filterBar';
      id: string;
      selected: string;
      options: Array<{ label: string; value: string; count?: number }>;
    }
  | {
      type: 'select';
      id: string;
      label?: string;
      value: string | number;
      options: Array<{ label: string; value: string | number }>;
    }
  | {
      type: 'button';
      id: string;
      label: string;
      variant?: 'primary' | 'default' | 'text' | 'danger';
      icon?: string;
      /** 点击按钮时通过 uiAction.payload 回传的可克隆数据。 */
      payload?: unknown;
    }
  | {
      /** 编辑完成后提交改动。失焦或按回车提交单行框，多行框用 Ctrl 或 Command 加回车提交。 */
      type: 'input' | 'textarea';
      id: string;
      label?: string;
      value: string;
      placeholder?: string;
      rows?: number;
    }
  | {
      /** 图片列表。按需指定各操作的标识，监听 uiAction 后由插件更新模型。 */
      type: 'imageGallery';
      id: string;
      items: Array<{
        /** 图库内唯一的图片标识，对单张图片的操作会携带此 itemId。 */
        id: string;
        src: string;
        caption?: string;
        /** 设置后以遮罩说明替代原图。 */
        redactedLabel?: string;
        /** 用于计算遮罩配色的图片地址，省略时使用默认占位效果。 */
        redactedColorSource?: string;
        rating?: string;
        ratingOptions?: Array<{ label: string; value: string; color?: string }>;
        tags?: string[];
        /** 单张图片操作时原样回传的可克隆数据。 */
        meta?: unknown;
      }>;
      emptyText?: string;
      captionPlaceholder?: string;
      /** 改变评级时发送所选选项的字符串值。 */
      ratingActionId?: string;
      /** 输入框失焦或回车时提交说明，空字符串表示清除。 */
      captionActionId?: string;
      /** 点击添加或回车后发送去除首尾空白的标签，忽略空白输入。 */
      tagAddActionId?: string;
      /** 移除标签时发送原始标签文字。 */
      tagRemoveActionId?: string;
      /** 请求删除图片时发送 itemId 和 meta，由插件决定是否删除。 */
      deleteActionId?: string;
      /** 向已有图片的图库拖入或粘贴图片时，每个不超过 16 MiB 的文件分别发送包含 name 和 dataUrl 的 value。 */
      dropActionId?: string;
    }
  | {
      type: 'empty';
      title?: string;
      description: string;
      art?: PluginThemedArt;
      actions?: PluginUiBlock[];
    };

/** 文档在指定 UI 视图中的完整模型。后一次提交替换前一次，插件应保留仍需显示的块。 */
export interface PluginUiViewModel {
  /** 按数组顺序渲染的界面块。可用空数组清空内容。 */
  blocks: PluginUiBlock[];
  /** 显示在正文下方的颜色图例。 */
  legend?: PluginDyeLegendItem[];
}

/** 按文件扩展名声明的编辑器视图。宿主可渲染界面模型，也可加载插件提供的隔离 HTML 页面。 */
export interface CustomEditorDefinition {
  /** 插件内的视图标识，长度为 2 至 81。以英文字母或数字开头，仅含英文字母、数字、点和短横线。 */
  id: string;
  title?: string;
  /** 与语言定义采用相同的扩展名格式，至少一个有效值，最多保留 32 个。 */
  extensions: string[];
  /** ui 使用宿主组件，html 使用沙箱页面。省略时，提供了非空 html 则使用 HTML 视图。 */
  kind?: 'ui' | 'html';
  /** 打开现有文档时建议的模式，分别为源码、预览和分栏。 */
  defaultMode?: 'edit' | 'preview' | 'split';
  /** 新建文件的首次打开模式，未设置时使用 defaultMode。 */
  newFileMode?: 'edit' | 'preview' | 'split';
  /** HTML 视图的完整页面或片段，必须含非空白内容，最多 2097152 个 UTF-16 码元。 */
  html?: string;
}

/** 自定义编辑器发给插件的消息。先确认 viewId 和 documentId，再按视图类型处理 payload。 */
export interface CustomEditorMessageEvent<T = unknown> {
  viewId: string;
  documentId: string;
  /** UI 视图可将泛型 T 指定为 PluginUiMessage，HTML 视图的消息体由插件约定。 */
  payload: T;
}

/** 宿主 UI 视图的消息体。正文变化会再次触发 viewReady，处理时应允许重复渲染。 */
export type PluginUiMessage =
  | { type: 'viewReady'; documentId: string; content: string }
  | {
      type: 'uiAction';
      /** 触发操作的控件标识，图库操作使用相应的操作标识。 */
      actionId: string;
      /** 输入、勾选、选择等操作产生的新值，具体类型由控件决定。 */
      value?: unknown;
      /** button 界面块定义的附加数据。 */
      payload?: unknown;
      /** 单张图片操作对应的图库条目标识。 */
      itemId?: string;
      /** 图片条目携带的自定义数据。 */
      meta?: unknown;
    };

/** 原生视图直接返回模型，函数仅保留在插件沙箱内。主动刷新时 content 缺省。 */
export interface PluginView extends Omit<CustomEditorDefinition, 'kind' | 'html'> {
  /** 根据文档生成模型。返回 null 时保留现有界面。 */
  render(input: {
    documentId: string;
    content?: string;
  }): PluginUiViewModel | null | Promise<PluginUiViewModel | null>;
  /** 接收控件消息和所属文档标识，避免标签切换时修改错误的文档。 */
  onAction?(
    action: Extract<PluginUiMessage, { type: 'uiAction' }> & { documentId: string },
  ): unknown;
}

/** 图片引用的解析结果。本地文件由宿主读取，已有图片数据地址和 HTTP(S) 地址直接返回。 */
export interface ImageAssetResult {
  /** 可供图片组件使用的地址。远程图片保留原始 URL，宿主不会在解析时下载它。 */
  dataUrl: string;
  /** 读取本地图片时提供的媒体类型。 */
  mimeType?: string;
  /** 解析后的本地路径或原始图片地址。 */
  resolvedPath: string;
}

/** 用户通过系统选择器选中的图片。文件不可预览或超过 16 MiB 时仍保留路径，dataUrl 为空字符串。 */
export interface PickedImageFile {
  name: string;
  /** 位于基准文档目录内时使用以 ./ 开头的相对路径，其他情况保留原路径。 */
  path: string;
  /** 系统选择器返回的完整路径。 */
  absolutePath: string;
  mimeType?: string;
  dataUrl: string;
}

/** 用户从侧栏或版本弹窗选中的版本。请以 id 定位条目，版本号和时间戳均可能为 null。 */
export interface VersionSelection {
  id: string;
  rev: number | null;
  timestamp: number | null;
  /** 可选的来源路径。当前宿主的侧栏和弹窗不发送此字段，请用 id 识别版本。 */
  path?: string;
}

/** 在已打开文档上显示的对比。宿主将参考内容放在左侧，右侧显示当前文档的编辑稿。 */
export interface DiffOptions {
  /** 参考版本当时的文件名，仅用于显示图标和选择高亮语言，不改变保存路径。 */
  originalName?: string;
  /** 指定已打开文档的完整路径或工作区相对路径，省略时使用活动标签。 */
  path?: string;
  /** 左侧参考正文，允许空字符串。 */
  content: string;
  label?: string;
  rev?: number;
  /** 参考版本的 Unix 毫秒时间戳，省略时使用当前时间。 */
  timestamp?: number;
  /** 点击操作时先保存当前文档，再将 document、draftContent 和 referenceContent 随参数发给命令。命令失败时保留对比。 */
  actions?: StatusAction[];
  actionLabel?: string;
}

/** 任务面板中的插件任务。插件负责提交进度并在完成后移除任务。 */
export interface PluginTask {
  title: string;
  status?: string;
  tone?: Tone;
  /** 用户点击任务操作时执行的本插件命令。 */
  command?: string;
  /** 传给任务命令的可克隆参数。 */
  args?: unknown;
  /** 进度百分比，建议使用 0 至 100。未知进度时省略。 */
  progress?: number;
  /** 设为 true 时同时打开任务面板。 */
  reveal?: boolean;
}

/** 事件名称与载荷的对应关系，供 sdk.on 推断回调参数。需要文档或版本信息的事件受相应清单权限限制。 */
export interface PluginEvents {
  /** 宿主成功保存或另存文件后广播文件路径与名称。 */
  didSave: { path: string; name: string };
  /** 宿主打开文件时广播文件路径与名称。 */
  didOpen: { path: string; name: string };
  /** 打开的文档列表发生变化，载荷为完整元信息列表。 */
  documentsChanged: DocumentInfo[];
  /** 编辑缓冲发生变化，载荷只含仍处于打开状态的文档标识。 */
  documentContentChanged: { documentIds: string[] };
  themeChanged: PluginTheme;
  /** 本插件公开配置的完整快照，已过滤凭据和工作区路径。 */
  configurationChanged: Record<string, unknown>;
  customEditorMessage: CustomEditorMessageEvent;
  /** 用户选中本插件提供的版本。 */
  versionSelected: VersionSelection;
  /** 用户请求刷新本插件的侧栏时间线，不含参数。 */
  versionRefresh: undefined;
  /** 用户关闭本插件发起的对比时通知该插件。 */
  diffClosed: { path?: string | null };
  /** 应用对比内容并保存后，宿主广播目标路径和保存的正文。 */
  diffApplied: { path: string; content: string };
}

/**
 * 每批最多接收 48 项，按原顺序返回等长数组，null 表示保留原样。
 * 超过 5 秒、抛出异常或返回数量不符时，宿主隐藏本批及该提供者尚未处理的条目。
 */
export type FilePresentationProvider = (
  entries: PluginFilePresentationEntry[],
) =>
  Array<PluginFilePresentationResult | null> | Promise<Array<PluginFilePresentationResult | null>>;

/**
 * 每次激活独享的 API 1 客户端。普通宿主调用返回 Promise，权限不足或参数无效时拒绝请求。
 * 事件订阅立即返回取消函数，注册方法则在宿主确认后返回注销函数。同类型同标识的注册与注销按顺序发送。
 * 注册操作超时时，SDK 在下一次同名操作之前尝试恢复原注册一次。普通写入超时后，请先重读状态再决定是否重试。
 */
export interface PluginApi {
  /** 只读宿主设置，插件自身的配置仍由 configuration 管理。 */
  settings: {
    /** 需要 editor.read。读取可迁移的宿主偏好与本机补全设置，不含私密路径和凭据。 */
    get(): Promise<Record<string, unknown> & { inlineCompletion: InlineCompletionSettings }>;
    /** 需要 editor.read。获取与设置页一致的选项。hasKey 只表示桌面端是否保存了密钥。 */
    getInlineCompletion(): Promise<InlineCompletionSettings>;
    /** 需要 editor.read。保存设置页或本机配置文件后接收完整选项，返回取消订阅函数。 */
    onDidChangeInlineCompletion(callback: PluginListener<InlineCompletionSettings>): Unsubscribe;
  };
  /** 在即时编辑和源码编辑器之间共享内联建议。 */
  inlineCompletion: {
    /** 需要 editor.read。用户在 AI 设置选中该来源后才调用。仅返回待插入文字，返回 null 放弃，不直接修改正文。 */
    register(
      definition: { id: string; title: string },
      provide: (request: InlineCompletionRequest) => string | null | Promise<string | null>,
    ): Promise<Unsubscribe>;
  };
  /** 与模块导出的 ui 共用同一套控件构造工具。 */
  readonly ui: typeof ui;
  /** 当前客户端使用的消息协议版本。 */
  readonly apiVersion: 1;
  /** 插件打包时的 SDK 版本。检查宿主能力时请使用 context 或 capabilities。 */
  readonly sdkVersion: string;
  /** 停止时先于清理回调触发。异步操作可监听此信号，避免停用后再提交结果。 */
  readonly signal: AbortSignal;
  /** 通过端口调用完整的宿主方法名。参数须可结构化克隆，结果类型 T 由调用方确认。常规操作优先使用对应命名空间。 */
  rpc<T = unknown>(method: string, args?: Record<string, unknown>): Promise<T>;
  /** 读取当前宿主的版本、授权、连接状态和主题。无需额外权限，不返回凭据或工作区绝对路径。 */
  context(): Promise<PluginContext>;
  /** 从宿主查询当前会话可用的能力，无需额外权限。 */
  capabilities: {
    /** 返回当前插件的可用能力名称列表，旧宿主未提供列表时返回空数组。 */
    get(): Promise<string[]>;
    /** 按能力全名判断是否可用，例如 editor.selection。缺少对应权限时也会返回 false。 */
    has(name: string): Promise<boolean>;
  };
  /** 读取或更新本插件清单声明的公开配置。无需额外权限。密钥和授权目录不会出现在返回值或变更事件中。 */
  configuration: {
    /** 读取完整公开配置。未设置的字段采用清单默认值，没有默认值时返回 null。 */
    get<T = Record<string, unknown>>(): Promise<T>;
    /** 按键合并普通字段并返回最新公开配置。宿主忽略未声明、不可修改或不符合选项约束的值。连接参数须由用户修改。 */
    update(patch: Record<string, unknown>): Promise<Record<string, unknown>>;
    /** 监听普通设置变化，每次收到完整公开配置。服务地址、工作区或凭据变动会重启插件，旧订阅随会话释放。 */
    onDidChange<T = Record<string, unknown>>(callback: PluginListener<T>): Unsubscribe;
  };
  /** 仅分析传入的字符串，不读取文档或磁盘，无需额外权限。 */
  markdown: {
    /** 使用宿主解析器返回顶层 mdast 节点、目录、折叠区间和围栏。行号从 1 开始，每次最多 512 Ki 个 UTF-16 码元。 */
    analyze(text: string): Promise<MarkdownAnalysis>;
    /** 返回当前宿主 Prism 已注册的预览语言和别名。图表与知识树由独立渲染器处理。 */
    languages(): Promise<string[]>;
  };
  /** 读取或订阅宿主的实际主题，无需额外权限。 */
  theme: {
    /** 取得当前主题，可用于首次渲染。 */
    get(): Promise<PluginTheme>;
    /** 读取当前宿主公共 CSS 变量快照，键带双短横线。原生组件直接继承样式，无需调用。 */
    tokens(): Promise<Record<string, string>>;
    /** 仅在主题发生切换时通知，订阅时不补发初值。 */
    onDidChange(callback: PluginListener<PluginTheme>): Unsubscribe;
  };
  /** 使用宿主通知中心，需要 ui.notifications 权限。 */
  notifications: {
    /**
     * 显示以插件名为标题的通知，正文最多 500 个 UTF-16 码元。duration 单位为毫秒，默认 4000，范围 1500 至 10000。
     * 每个会话在 10 秒内最多发送 8 条，超过限制时请求以 RATE_LIMITED 失败。
     */
    show(message: string, options?: { tone?: Tone; duration?: number }): Promise<boolean>;
  };
  /** 按插件标识隔离的持久存储，需要 storage 权限。键长为 1 至 80，只接受英文字母、数字、下划线、点和短横线。 */
  storage: {
    /** 按键读取保存的 JSON 值。键不存在时返回 undefined。 */
    get<T = unknown>(key: string): Promise<T | undefined>;
    /** 覆盖指定键并持久化，保存成功返回 true。值须能序列化为 JSON，序列化后最多 16777216 个 UTF-16 码元。 */
    set(key: string, value: unknown): Promise<boolean>;
    /** 列出当前插件存储中符合键名规则的所有键，不读取对应的值。 */
    keys(): Promise<string[]>;
    /** 删除指定键并保存。返回是否实际移除了该键，存储失败时拒绝请求。 */
    delete(key: string): Promise<boolean>;
  };
  /**
   * 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。
   * 单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。
   */
  workspace: {
    /** 需要 workspace.read。列出目录直属条目，省略路径时列根目录。跳过点号开头的名称和符号链接。 */
    list(path?: string): Promise<{ name: string; directory: boolean }[]>;
    /** 需要 workspace.read。读取磁盘上的 UTF-8 文本及其校验值。文件不存在时两项均为 null，空文件的正文为空字符串。 */
    read(path: string): Promise<{ content: string | null; checksum: string | null }>;
    /** 需要 workspace.read。按发生顺序返回最近的文件移动，仅包含两端都在授权范围内的相对路径。 */
    moves(): Promise<{ id: string; from: string; to: string }[]>;
    /** 需要 workspace.write。移动到未占用的相对路径，同时迁移本地历史。要求源摘要匹配且没有未保存的编辑。 */
    move(path: string, destination: string, expectedHash: string): Promise<boolean>;
    /**
     * 需要 workspace.write。新建文件可省略 expectedHash，覆盖时传入 workspace.read 的 checksum。
     * 宿主按需创建父目录并原子写入。磁盘版本不符或文档有未保存修改时拒绝覆盖。
     */
    write(path: string, content: string, expectedHash?: string | null): Promise<boolean>;
    /** 需要 workspace.write。用 workspace.read 返回的校验值删除磁盘文件。版本不符或存在未保存修改时拒绝删除。 */
    delete(path: string, expectedHash: string): Promise<boolean>;
  };
  /** 通过宿主访问已配置的服务，需要 network 权限和有效连接配置。凭据由宿主附加。 */
  net: {
    /**
     * path 以单个 / 开头，相对于配置的服务目录解析。默认 GET，请求体按 JSON 编码。
     * 请求体和响应体各限 4 MiB，网络等待上限为 30 秒。重定向、非 JSON 响应和网络故障会使请求失败。
     * 传 signal 可停止等待并请求宿主取消传输，已到达服务端的操作无法撤回。其他响应即使是 HTTP 错误状态也会返回 status 和 data，请自行判断是否成功。
     */
    request<T = unknown>(
      path: string,
      options?: {
        method?: 'GET' | 'PUT' | 'POST' | 'DELETE';
        body?: unknown;
        signal?: AbortSignal;
      },
    ): Promise<{ status: number; data: T }>;
  };
  /** 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。 */
  editor: {
    /** 需要 editor.read。读取活动文档及其未保存内容，没有活动文档时返回 null。 */
    getActiveDocument(): Promise<PluginDocument | null>;
    /** 需要 editor.read。按标签标识读取正文快照，无需切换标签。文档不存在时返回 null。 */
    getDocument(documentId: string): Promise<PluginDocument | null>;
    /** 需要 editor.read。按标签顺序返回全部文档元信息，不包含正文。 */
    listDocuments(): Promise<DocumentInfo[]>;
    /** 需要 editor.write。切换到已打开的标签，找不到文档时拒绝请求。 */
    focusDocument(documentId: string): Promise<boolean>;
    /** 需要 editor.read。读取目标文档的源码选区，缺省时使用活动文档。文档不存在时返回 null，未挂载源码编辑器时拒绝请求。 */
    getSelection(documentId?: string): Promise<PluginSelection | null>;
    /**
     * 需要 editor.write。传入当前正文的校验值和从零开始的 UTF-16 半开区间，省略 to 仅移动光标。
     * 文档已变化、选区越界或没有对应的源码编辑器时拒绝请求。
     */
    setSelection(
      documentId: string,
      expectedChecksum: string,
      from: number,
      to?: number,
    ): Promise<boolean>;
    /** 需要 editor.read。打开与指定参考正文的对比，目标文档须已打开。操作命令成功后关闭对比，失败时保留界面。 */
    showDiff(options: DiffOptions): Promise<boolean>;
    /**
     * 需要 editor.read。为已打开的文档显示前 100 个版本，省略 path 使用活动文档。
     * 用户选中时触发版本事件，若条目含 content 则同时打开对比。
     */
    showVersions(options: {
      path?: string;
      title?: string;
      items: VersionItem[];
    }): Promise<boolean>;
    /**
     * 需要 editor.write 和 workspace.read。从工作区重载已打开文档，成功返回 true，文件已删除时关闭标签并返回 false。
     * 文档位于工作区外、有未保存修改，或等待期间路径或正文发生变化时，拒绝覆盖。
     */
    reloadDocument(documentId: string): Promise<boolean>;
    /**
     * 需要 editor.write。提交 1 至 1000 条基于同一快照的编辑，范围不可重叠。校验值过期或区间非法时整批拒绝。
     * 可修改源码、活动的 Markdown 即时编辑器或自定义编辑器的文档缓冲，成功返回新正文的校验值。写入磁盘仍需另行保存。
     */
    applyEdits(
      documentId: string,
      expectedChecksum: string,
      edits: TextEdit[],
    ): Promise<{ documentId: string; checksum: string }>;
    /** 读取目标文档，按本次快照构建并提交编辑。需要 editor.read 和 editor.write。空编辑或文档已关闭时返回 null，冲突不自动重试。 */
    editDocument(
      documentId: string,
      buildEdits: (doc: PluginDocument) => TextEdit[] | null | Promise<TextEdit[] | null>,
    ): Promise<{ documentId: string; checksum: string } | null>;
    /** 需要 editor.read。相对地址优先按文档目录解析。本地图片超过 16 MiB 时拒绝读取，远程图片地址原样返回。 */
    readImageAsset(documentId: string, src: string): Promise<ImageAssetResult>;
    /**
     * 需要 editor.write 或 ui.customEditors。打开系统选图框，默认多选，返回前 20 张，取消时返回空数组。
     * 传入 documentId 可指定计算相对路径的基准文档，缺省时使用活动标签。
     */
    pickImages(options?: {
      documentId?: string;
      multiple?: boolean;
      title?: string;
    }): Promise<PickedImageFile[]>;
    /** 监听成功保存或另存的文件路径与名称，无需额外权限。事件不含正文。 */
    onDidSave(callback: PluginListener<PluginEvents['didSave']>): Unsubscribe;
    /** 需要 editor.read。监听文档列表和元信息变化。若首次通知早于订阅，可调用 listDocuments 获取当前状态。 */
    onDidChangeDocuments(callback: PluginListener<DocumentInfo[]>): Unsubscribe;
    /** 需要 editor.read。输入暂停 120 毫秒后合并推送仍处于打开状态的文档 ID。需要正文时按 ID 读取最新快照。 */
    onDidChangeContent(
      callback: PluginListener<PluginEvents['documentContentChanged']>,
    ): Unsubscribe;
  };
  /** 管理插件提供的 Monaco 语言，需要 languages 权限。 */
  languages: {
    /** 注册分词器、配色和扩展名映射。定义无效时请求失败，成功后返回仅用于本次注册的注销函数。 */
    register(definition: PluginLanguageDefinition): Promise<Unsubscribe>;
    /** 按语言标识移除本插件的贡献。重复调用仍返回 true，宿主可保留 Monaco 内部已登记的语言标识。 */
    remove(id: string): Promise<boolean>;
  };
  /** 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。 */
  customEditors: {
    /** 注册带 render 和可选 onAction 的原生视图，自动分派首帧与控件事件。同一文档只提交最新一轮渲染结果。 */
    registerView(definition: PluginView): Promise<Unsubscribe>;
    /** 重新调用指定视图的 render，回调可用 documentId 获取最新内容。未注册、已关闭或结果过期时返回 false。 */
    refreshView(viewId: string, documentId: string): Promise<boolean>;
    /** 注册或替换视图，成功返回注销函数。同名 UI 视图更新保留文档模型，改为 HTML 时释放该视图的全部模型。 */
    register(definition: CustomEditorDefinition): Promise<Unsubscribe>;
    /** 注销当前插件的指定视图并释放对应模型，重复移除仍返回 true。 */
    remove(id: string): Promise<boolean>;
    /**
     * 按视图和文档标识替换完整 UI 模型，后台标签也可更新。文档已关闭或没有对应 UI 注册时返回 false。
     * 文档关闭、视图注销或插件停用会释放相关模型。异步更新应沿用原消息中的 documentId。
     */
    setViewModel(
      viewId: string,
      documentId: string,
      viewModel: PluginUiViewModel,
    ): Promise<boolean>;
    /**
     * 向已挂载的 HTML 视图发送消息。省略 documentId 或传 null 时广播给本插件的同名视图。
     * 返回值仅表示是否匹配已挂载视图。页面尚未就绪时可能忽略消息。
     */
    postMessage(message: {
      viewId: string;
      documentId?: string | null;
      payload: unknown;
    }): Promise<boolean>;
    /** 按位置参数发送 HTML 视图消息，语义与对象形式相同。向所有同名视图广播时将 documentId 设为 null。 */
    postMessage(viewId: string, documentId: string | null, payload: unknown): Promise<boolean>;
    /** 监听自定义视图消息。UI 视图使用 PluginUiMessage，HTML 视图通过 window.mokidownView.postMessage 发送自定义载荷。 */
    onDidReceiveMessage<T = unknown>(
      callback: PluginListener<CustomEditorMessageEvent<T>>,
    ): Unsubscribe;
  };
  /** 写入系统剪贴板，需要 clipboard.write 权限。 */
  clipboard: {
    /** 将纯文本写入剪贴板。成功返回 true，剪贴板不可用或系统拒绝写入时请求失败。 */
    writeText(text: string): Promise<boolean>;
  };
  /** 管理侧栏时间线并接收版本事件，需要 editor.read 权限。 */
  versions: {
    /** 注册或替换指定路径的版本来源。侧栏只保留前 100 条元信息，用户选择后由插件提供正文。 */
    set(source: VersionSource): Promise<boolean>;
    /** 使用提交来源时的原始路径移除该版本列表，其他路径不受影响。 */
    remove(path: string): Promise<boolean>;
    /** 监听侧栏或 editor.showVersions 弹窗中的选择。回调收到版本标识和可选的版本信息。 */
    onDidSelect(callback: PluginListener<VersionSelection>): Unsubscribe;
    /** 用户点击侧栏的刷新按钮时触发。回调不含路径，可重读当前文档并更新版本列表。 */
    onDidRequestRefresh(callback: PluginListener<undefined>): Unsubscribe;
  };
  /** 管理限定在 Markdown 内容区的样式，需要 styles.markdown 权限。 */
  styles: {
    /**
     * 新增或替换本插件的样式，id 以小写字母或数字开头，仅含小写字母、数字、点和短横线，最长 80。
     * 样式文本最多 131072 个 UTF-16 码元。支持普通规则、`@media` 和 `@supports`，拒绝外部资源和未展开的嵌套规则。
     */
    setMarkdown(id: string, css: string): Promise<boolean>;
    /** 按标识撤销一项样式。插件停用时宿主会一并清除剩余样式。 */
    remove(id: string): Promise<boolean>;
  };
  /** 注册供本插件的状态栏、任务或对比操作调用的命令，需要 commands 权限。 */
  commands: {
    /** 将命令标识、标题和本地处理器一起声明。仅标识和标题发送到宿主。 */
    register<Args = unknown>(command: {
      id: string;
      title: string;
      /** 执行本地命令。宿主请求回执时，返回值须可结构化克隆。 */
      run(args: Args): unknown;
    }): Promise<Unsubscribe>;
    /**
     * 注册命令并返回注销函数。命令标识遵循 StatusAction.id 的格式，回调可同步返回或返回 Promise。
     * 宿主请求回执时，结果必须可结构化克隆。抛出异常或拒绝 Promise 会使本次命令失败。
     */
    register<Args = unknown>(
      id: string,
      title: string,
      callback: (args: Args) => unknown,
    ): Promise<Unsubscribe>;
  };
  /** 在固定位置复用宿主控件，需要 ui.slots 权限。交互命令还需 commands 权限。 */
  slots: {
    /** 按标识新增或整体替换一个控件组。校验失败保留原组，目标文档已关闭时返回 false。 */
    set(id: string, slot: PluginSlot): Promise<boolean>;
    /** 移除当前插件的控件组，不影响命令注册。 */
    remove(id: string): Promise<boolean>;
  };
  /** 在宿主状态栏展示文字、图标和文档操作，需要 ui.statusBar 权限。 */
  statusBar: {
    /** 按标识新增或替换状态项。标识格式与 StatusAction.id 一致，图标或操作列表校验失败时保留上一项。 */
    set(id: string, item: StatusItem): Promise<boolean>;
    /** 移除本插件指定的状态项，不会注销关联命令。 */
    remove(id: string): Promise<boolean>;
  };
  /** 提供文件类型图标，需要 ui.fileIcons 权限。 */
  fileIcons: {
    /** 新增或替换一项图标匹配规则。标识格式与 StatusAction.id 一致，静态 SVG 校验失败时拒绝请求。 */
    set(id: string, item: FileDecoration): Promise<boolean>;
    /** 按标识移除文件图标规则，保留其他插件和本插件的其他规则。 */
    remove(id: string): Promise<boolean>;
  };
  /** 提供文件列表的静态 SVG 标记，与文件图标共用 ui.fileIcons 权限。 */
  fileBadges: {
    /** 新增或替换一项文件标记，标识格式与 StatusAction.id 一致。title 可为图标补充悬停说明。 */
    set(id: string, item: FileDecoration): Promise<boolean>;
    /** 按标识撤销静态文件标记，不影响文件展示提供者生成的文字徽章。 */
    remove(id: string): Promise<boolean>;
  };
  /** 根据文件头或搜索上下文添加徽章、隐藏文件，需要 ui.filePresentation 权限。 */
  filePresentation: {
    /**
     * 注册文件展示回调。扩展名须与清单的 fileExtensions 有交集，只有匹配项会交给回调。
     * 声明此权限的插件须在启动后的 12 秒内完成至少一次注册。首批文件可能早于注册回执到达。
     */
    register(
      definition: { id: string; extensions: string[] },
      callback: FilePresentationProvider,
    ): Promise<Unsubscribe>;
    /** 请求宿主重新计算该提供者负责的文件展示。返回 true 表示请求已处理，不等待各批次结果。 */
    refresh(id: string): Promise<boolean>;
  };
  /** 管理任务面板中的插件任务，与状态栏共用 ui.statusBar 权限。 */
  tasks: {
    /** 新增或更新任务。标识格式与 StatusAction.id 一致，只有 reveal 为 true 时才主动打开任务面板。 */
    set(id: string, task: PluginTask): Promise<boolean>;
    /** 从任务面板移除指定项。若有对应后台操作，插件须自行停止它。 */
    remove(id: string): Promise<boolean>;
  };
  /** 按事件名订阅已知载荷类型。同一事件重复订阅同一函数时仅最后一次有效。取消订阅不会中止已开始的回调。 */
  on<K extends keyof PluginEvents>(name: K, callback: PluginListener<PluginEvents[K]>): Unsubscribe;
  /** 按字符串订阅扩展事件。回调应先检查未知载荷的结构，再读取具体字段。 */
  on(name: string, callback: PluginListener<unknown>): Unsubscribe;
  /** 登记本地资源清理函数并返回该函数本身。停用后登记会立即执行。清理时请勿依赖新的宿主请求。 */
  onDispose<T extends PluginCleanup>(callback: T): T;
  /** 立即中止 signal、关闭端口并以 PLUGIN_STOPPED 拒绝未完成和后续请求，再逆序调用清理函数。可重复调用。 */
  dispose(): void;
}

/** 当前打包进插件的 SDK 版本。查询宿主实际版本请使用 context。 */
export const SDK_VERSION: string;

/** 宿主拒绝请求、SDK 超时或客户端停用时返回的错误。可按 code 决定是否重试。 */
export class PluginError extends Error {
  /** 常见值包括 PERMISSION_DENIED、RPC_TIMEOUT 和 PLUGIN_STOPPED，未分类时为 PLUGIN_ERROR。 */
  code: string;
  /** 按错误消息与可选分类码构造插件错误，省略 code 时使用 PLUGIN_ERROR。 */
  constructor(message: string, code?: string);
}

/** 设置面板与本机文件共享的非敏感偏好。 */
export interface InlineCompletionSettings {
  enabled: boolean;
  automatic: boolean;
  markdown: boolean;
  code: boolean;
  provider: string;
  endpoint: string;
  model: string;
  delay: number;
  context: number;
  tokens: number;
  hasKey: boolean;
}
/** 插件只收到当前光标两边的有限上下文。 */
export interface InlineCompletionRequest {
  /** 输入继续、光标移动、候选取消或插件停用时中止，可直接传给 net.request。 */
  signal: AbortSignal;
  editor: 'monaco' | 'milkdown';
  trigger: 'automatic' | 'manual';
  language: string;
  prefix: string;
  suffix: string;
  maxTokens: number;
}
/** 通过已有端口创建独立插件客户端时使用的连接选项。 */
export interface PluginClientOptions {
  /** 单次 RPC 的等待上限，默认 35000 毫秒，含宿主排队时间。超时不会取消宿主操作。 */
  timeoutMs?: number;
}

/** 接管已有 MessagePort 并开始接收消息，供协议测试或集成使用。完成后由调用方执行 dispose 关闭端口。 */
export function createPluginClient(port: MessagePort, options?: PluginClientOptions): PluginApi;

/** 入口生命周期。停用时先中止 signal，按逆序清理已登记资源，最后调用 deactivate。 */
export interface PluginDefinition {
  /** 获得独立客户端，可返回停用时调用的清理函数。 */
  activate(api: PluginApi): void | PluginCleanup | Promise<void | PluginCleanup>;
  deactivate?: PluginCleanup;
}

/**
 * 声明插件入口。每个沙箱只调用一次，SDK 会接收父窗口传来的首个插件端口并执行激活函数。
 * 激活函数可同步或异步返回清理函数。激活失败会向宿主报告错误并释放客户端，页面卸载时也会执行清理。
 */
export function definePlugin(definition: PluginDefinition | PluginDefinition['activate']): void;

/** 每个插件实例的服务和清理函数相互隔离。服务按声明顺序创建。 */
export interface PluginScope {
  readonly api: PluginApi;
  readonly signal: AbortSignal;
  /** 返回当前实例已经启动的服务，未注册时抛出异常。 */
  get<T>(token: Service<T>): T;
  /** 在停用或启动失败时逆序调用，已停用时立即执行。 */
  onDispose(cleanup: PluginCleanup): void;
}

/** 服务定义也是注入键。工厂可异步获取依赖，名称仅用于诊断。 */
export interface Service<T> {
  readonly kind: 'service';
  readonly name: string;
  readonly create: (scope: PluginScope) => T | Promise<T>;
}

/** 初始化一个模块，可异步运行并返回清理函数。 */
export type FeatureSetup = (
  scope: PluginScope,
) => void | PluginCleanup | Promise<void | PluginCleanup>;
/** 组合入口支持服务、初始化函数及其嵌套数组。 */
export type PluginFeature = Service<unknown> | FeatureSetup | readonly PluginFeature[];

/** 作为入口的默认导出。打包工具负责挂载，模块导入时不会发送握手。 */
export function plugin(...features: PluginFeature[]): {
  readonly kind: 'mokidown.plugin';
  /** 依次启动各模块并返回整个实例的清理函数，由打包入口调用。 */
  activate(api: PluginApi): Promise<Unsubscribe>;
};
/** 可异步初始化。消费者通过 scope.get(token) 获取本次激活的实例。 */
export function service<T>(name: string, create: Service<T>['create']): Service<T>;
/** 注册本地命令。 */
export function command<T = unknown>(
  id: string,
  title: string,
  run: (scope: PluginScope, args: T) => unknown,
): FeatureSetup;
/** 按事件名推断载荷类型。 */
export function on<K extends keyof PluginEvents>(
  event: K,
  handler: (scope: PluginScope, payload: PluginEvents[K]) => unknown,
): FeatureSetup;
/** 视图可以返回完整模型、单个控件、控件数组，或用 null 跳过本次刷新。 */
export type ViewResult = PluginUiViewModel | PluginUiBlock | PluginUiBlock[] | null;
/** 组合视图、JSX 控件和按标识分派的本地操作。 */
export function view(
  definition: Omit<CustomEditorDefinition, 'kind' | 'html'> & {
    /** 使用当前实例的服务和文档快照生成视图，同一文档仅提交最新结果。 */
    render(
      scope: PluginScope,
      input: Parameters<PluginView['render']>[0],
    ): ViewResult | Promise<ViewResult>;
    actions?: Record<
      string,
      (scope: PluginScope, action: Parameters<NonNullable<PluginView['onAction']>>[0]) => unknown
    >;
  },
): FeatureSetup;

/** 模块类、控制器或可由构造器注入的服务。 */
export type PluginClass<T = object> = new (...args: never[]) => T;
/** 令牌按引用标识，字符串令牌按值匹配。 */
export type InjectionToken = string | symbol | PluginClass | Service<unknown>;
/** 注入本次激活的 PluginApi，权限仍受清单约束。 */
export const PLUGIN_API: unique symbol;
/** 注入当前模块的作用域，可登记清理函数或访问已就绪的组合服务。 */
export const PLUGIN_SCOPE: unique symbol;
/** 类和异步工厂在每次激活中创建一次。useValue 原样返回给定的值。 */
export type ModuleProvider =
  | PluginClass
  | Service<unknown>
  | { provide: InjectionToken; useClass: PluginClass }
  | { provide: InjectionToken; useValue: unknown }
  | {
      provide: InjectionToken;
      useFactory: (...args: never[]) => unknown;
      inject?: readonly InjectionToken[];
    };
/** 模块或控制器可以挂载已有的命令、事件和视图组合。 */
export type ModuleFeature = FeatureSetup | readonly ModuleFeature[];
/** 模块默认私有，只向导入方开放 exports 列出的服务。 */
export interface ModuleOptions {
  imports?: readonly PluginClass[];
  providers?: readonly ModuleProvider[];
  exports?: readonly InjectionToken[];
  controllers?: readonly PluginClass[];
  features?: readonly ModuleFeature[];
}
/** 标记模块入口和它的依赖。需要开启 TypeScript experimentalDecorators。 */
export function Module(options: ModuleOptions): ClassDecorator;
/** 标记由模块容器实例化的服务类。 */
export function Injectable(): ClassDecorator;
/** 将控制器实例的命令、事件以及 features() 返回的视图挂载到当前模块。 */
export function Controller(): ClassDecorator;
/** 以显式令牌注入构造参数，不读取设计期类型元数据。 */
export function Inject(token: InjectionToken): ParameterDecorator;
/** 绑定命令，实例方法接收命令参数。 */
export function Command(id: string, title: string): MethodDecorator;
/** 绑定宿主事件，实例方法接收事件载荷。 */
export function On(event: keyof PluginEvents): MethodDecorator;
/** 构造完成后运行，支持异步初始化，失败将触发整次激活回滚。 */
export interface OnModuleInit {
  /** 在使用实例前完成初始化。 */
  onModuleInit(): void | Promise<void>;
}
/** 释放资源时由插件作用域按逆序调用。 */
export interface OnModuleDestroy {
  /** 同步清理监听器、定时器等资源。 */
  onModuleDestroy(): void;
}
/** 用模块图创建默认导出，仍走已有组合插件的握手与激活协议。 */
export function nestPlugin(root: PluginClass): ReturnType<typeof plugin>;

/** 单次命令或事件的路由上下文，服务由同一插件激活实例共享。 */
export interface RouteContext<T = unknown> extends PluginScope {
  readonly type: 'command' | 'event';
  readonly id: string;
  readonly payload: T;
}
/** 调用 next 进入后续处理器，也可直接返回以提前结束。 */
export type PluginMiddleware<T = unknown> = (
  context: RouteContext<T>,
  next: () => Promise<unknown>,
) => unknown;
/** Express 风格的插件定义，可直接作为默认导出。 */
export interface ExpressPlugin extends PluginDefinition {
  readonly kind: 'mokidown.plugin';
  /** 在后续注册的命令与事件前执行中间件。 */
  use(middleware: PluginMiddleware): this;
  /** 挂载服务、视图或需要随停用清理的初始化函数。 */
  mount(...features: PluginFeature[]): this;
  /** 按命令 ID 分派载荷，返回值作为命令结果。 */
  command<T = unknown>(id: string, title: string, handler: PluginMiddleware<T>): this;
  /** 按宿主事件名称推断消息载荷。 */
  on<K extends keyof PluginEvents>(event: K, handler: PluginMiddleware<PluginEvents[K]>): this;
}
/** 建立独立的中间件栈与路由表，不创建 HTTP 服务。 */
export function expressPlugin(): ExpressPlugin;
