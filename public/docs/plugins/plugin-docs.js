(() => {
  const index = [["开始使用","创建第一个插件","./index.html","用官方脚手架创建一个文档摘要插件。每次输入，预览区和状态栏都会更新字符数。点击按钮，就能把结果复制到剪贴板。"],["创建第一个插件","创建项目","./index.html#create",""],["创建第一个插件","启动开发服务","./index.html#start",""],["创建第一个插件","在编辑器里连接","./index.html#connect",""],["创建第一个插件","修改第一行代码","./index.html#change",""],["创建第一个插件","生成安装包","./index.html#build",""],["开始使用","脚手架与模板","./scaffold.html","运行 npx --yes github:hhyufan/create-mokidown-plugin，先选语言。选 TypeScript 后按回车使用 DI，选“否”会保留类型检查并使用组合函数。选 JavaScript 直接进入目录设置。"],["脚手架与模板","选择起点","./scaffold.html#templates",""],["脚手架与模板","直接指定参数","./scaffold.html#flags",""],["脚手架与模板","使用本地 SDK","./scaffold.html#source",""],["脚手架与模板","在连接编辑器前检查界面","./scaffold.html#ui-check",""],["脚手架与模板","开发会话与重载","./scaffold.html#session",""],["开始使用","项目结构","./structure.html","每个代码块都可以单独切换 TS + DI 和 JavaScript。下面的源码取自脚手架生成的摘要插件，文件名和导入路径与生成项目一致。"],["项目结构","入口文件与模块","./structure.html#entry",""],["项目结构","修改什么文件","./structure.html#files",""],["项目结构","共享一个服务","./structure.html#service",""],["项目结构","事件和视图","./structure.html#controller",""],["项目结构","异步服务初始化","./structure.html#factory",""],["项目结构","从组合函数迁移","./structure.html#scope",""],["开始使用","清单与权限","./manifest.html","manifest.json 告诉宿主从哪里加载插件、允许它做什么。先对照文档摘要插件的清单，再决定自己的项目要保留哪些权限。"],["清单与权限","声明入口","./manifest.html#fields",""],["清单与权限","按功能申请权限","./manifest.html#permissions",""],["清单与权限","校验界面定义","./manifest.html#sdk-ui",""],["清单与权限","让用户配置插件","./manifest.html#settings",""],["插件开发","命令与事件","./commands.html","把需要用户主动触发的行为写成命令，把保存、切换标签等宿主变化交给事件订阅。下面两个例子都可以作为独立的 src/index.ts 或 src/index.js 入口。"],["命令与事件","按需运行命令","./commands.html#command",""],["命令与事件","监听保存事件","./commands.html#events",""],["命令与事件","组合命令和订阅","./commands.html#combine",""],["插件开发","文档与选区","./editor.html","此例需要 commands、editor.read 和 editor.write。文档快照包含未保存正文和校验和。编辑及设置选区都要求 expectedChecksum，避免异步返回覆盖用户后续输入。偏移使用 UTF-16，与 JavaScript 字符串一致。多个编辑范围不得重叠。"],["文档与选区","把选中的文字改为引用","./editor.html#section-1",""],["文档与选区","文档变化后怎样重新读取","./editor.html#section-2",""],["插件开发","内联补全与设置","./inline-completion.html","用一个不联网的例子验证补全。插件只返回待插入的字符串，编辑器负责显示、接受和撤销。给清单添加 editor.read，再把下面的代码作为插件入口。"],["内联补全与设置","注册补全来源","./inline-completion.html#register",""],["内联补全与设置","处理一次请求","./inline-completion.html#request",""],["内联补全与设置","读取与监听设置","./inline-completion.html#settings",""],["内联补全与设置","本机配置文件","./inline-completion.html#json",""],["插件开发","状态栏与差异操作","./ui.html","将状态绑定到 doc.id，切换标签时宿主会隐藏它。下文的 sdk 指回调作用域中的 api。此例假定你已经注册了 reading.review 和 reading.apply，并持有当前快照 doc 和参考文本 referenceText。清单需要 commands、ui.statusB"],["状态栏与差异操作","关联文档与命令","./ui.html#section-1",""],["状态栏与差异操作","处理差异操作","./ui.html#section-2",""],["插件开发","生命周期","./lifecycle.html","JavaScript 和关闭 DI 的 TypeScript 项目按 plugin() 参数顺序启动。service() 每次激活创建新实例，后面的功能通过 get(token) 读取它。用 onDispose 清理定时器和外部订阅。"],["生命周期","模块按什么顺序启动","./lifecycle.html#section-1",""],["生命周期","处理超时和停止","./lifecycle.html#section-2",""],["生命周期","释放计时器","./lifecycle.html#section-3",""],["生命周期","激活失败后如何恢复","./lifecycle.html#section-4",""],["插件开发","目录、存储与请求","./resources.html","先确认数据属于哪一层。插件偏好保存在公开配置，索引缓存放入插件存储，项目文件保存在用户授权目录。对外请求经宿主配置的服务地址发送。"],["目录、存储与请求","公开配置和私有缓存","./resources.html#config",""],["目录、存储与请求","核对磁盘版本后写入","./resources.html#workspace",""],["目录、存储与请求","请求已配置的 JSON 服务","./resources.html#request",""],["插件开发","图片、任务与版本","./integrations.html","以下片段在命令回调中使用 api。异步操作开始前保存文档 ID，完成时仍然使用这个 ID，避免用户切换标签后修改了另一份文档。"],["图片、任务与版本","选择图片和复制引用","./integrations.html#images",""],["图片、任务与版本","报告耗时任务","./integrations.html#tasks",""],["图片、任务与版本","在时间线和弹窗提供版本","./integrations.html#versions",""],["插件开发","视图通信与兼容","./bridge.html","优先使用 SDK 的 view()。需要对接现有消息处理器时，可直接使用底层客户端。以下视图接口需要 ui.customEditors。"],["视图通信与兼容","区分模型和事件","./bridge.html#native",""],["视图通信与兼容","隔离 HTML 消息","./bridge.html#html",""],["视图通信与兼容","检查运行时能力","./bridge.html#versions",""],["视图通信与兼容","停止订阅","./bridge.html#events",""],["界面与样式","自定义视图","./views.html","用 view 将一种文件扩展名关联到预览。渲染函数返回界面描述，宿主负责实际控件、主题和交互。"],["自定义视图","显示文档摘要","./views.html#render",""],["自定义视图","把控件接到回调","./views.html#actions",""],["自定义视图","何时重新渲染","./views.html#refresh",""],["界面与样式","从扩展名到预览","./file-view.html","让 .mnote 新文件先进入源码编辑，再次打开时直接显示正文。先用脚手架创建摘要项目，在现有清单里保留入口和版本，合并下面两项。"],["从扩展名到预览","声明文件类型","./file-view.html#manifest",""],["从扩展名到预览","渲染当前标签的内容","./file-view.html#view",""],["从扩展名到预览","让操作回写源码","./file-view.html#update",""],["从扩展名到预览","阅读 .naiv5 实现","./file-view.html#case",""],["界面与样式","文件筛选与行尾","./presentation.html","文件行有三种入口。替换文件图标用 fileIcons，叠加静态标记用 fileBadges，需要看文件头或搜索条件时使用 filePresentation。"],["文件筛选与行尾","按文件头筛选","./presentation.html#rows",""],["文件筛选与行尾","处理搜索和批次","./presentation.html#query",""],["文件筛选与行尾","指定图标与角标","./presentation.html#decorations",""],["界面与样式","工作台插槽","./locations.html","在文件树上方放一个筛选开关，在编辑区底部放复查按钮，或给特定文档追加状态。插槽由工作台定位，插件只提交控件和命令。"],["工作台插槽","选择插入位置","./locations.html#positions",""],["工作台插槽","从插槽调用命令","./locations.html#command",""],["工作台插槽","限定到标签","./locations.html#scope",""],["界面与样式","编写侧栏助手","./agent.html","在编辑区放一个可折叠的侧栏，输入内容后显示回复。先用本地回显验证命令和插槽，再接入模型。清单声明 ui.slots 和 commands。"],["编写侧栏助手","接收输入","./agent.html#drawer",""],["编写侧栏助手","更新消息与停止生成","./agent.html#messages",""],["编写侧栏助手","确认修改","./agent.html#review",""],["编写侧栏助手","运行完整示例","./agent.html#sample",""],["界面与样式","薄涂、蒙版与高亮","./drawing.html","把词法和业务含义留在插件里。源码编辑器按 token 着色，预览用薄涂标出同一批片段。两处均由宿主解析颜色名，切换主题后继续使用当前应用样式。"],["薄涂、蒙版与高亮","从分词得到薄涂和图例","./drawing.html#dye",""],["薄涂、蒙版与高亮","控制过滤后的图片和空状态","./drawing.html#mask",""],["薄涂、蒙版与高亮","为源码注册语言","./drawing.html#monarch",""],["薄涂、蒙版与高亮","使用实时主题","./drawing.html#theme",""],["界面与样式","Markdown 语法与分析","./syntax.html","在视图中返回 ui.markdown(source)，由当前 MokiDown 预览器渲染整段文本。处理结构时把同一份文本交给 api.markdown.analyze。两者与宿主使用相同的语法插件。无需逐行拆成标题、表格和段落。"],["Markdown 语法与分析","显示正文并接收链接","./syntax.html#render",""],["Markdown 语法与分析","语法速查","./syntax.html#syntax",""],["Markdown 语法与分析","在示例文件里试用扩展语法","./syntax.html#special",""],["Markdown 语法与分析","读取语法树、大纲和折叠范围","./syntax.html#analysis",""],["界面与样式","文档界面块","./blocks.html","当插件已经有一份结构化数据，可以让 view 的 render 返回 { blocks: [...] }。每次刷新都会替换整个模型。把下面的对象放入数组，按展示顺序排列。常用的布局和表单也可以混入 TSX 组件。"],["文档界面块","原生排版 · markdown","./blocks.html#block-markdown",""],["文档界面块","标题 · heading","./blocks.html#block-heading",""],["文档界面块","页头 · header","./blocks.html#block-header",""],["文档界面块","提示 · alert","./blocks.html#block-alert",""],["文档界面块","引文 · quote","./blocks.html#block-quote",""],["文档界面块","分区 · section","./blocks.html#block-section",""],["文档界面块","代码块 · codeBlock","./blocks.html#block-codeBlock",""],["文档界面块","行内代码 · inlineCodes","./blocks.html#block-inlineCodes",""],["文档界面块","标签列表 · tagList","./blocks.html#block-tagList",""],["文档界面块","筛选栏 · filterBar","./blocks.html#block-filterBar",""],["文档界面块","选择器 · select","./blocks.html#block-select",""],["文档界面块","操作按钮 · button","./blocks.html#block-button",""],["文档界面块","单行编辑 · input","./blocks.html#block-input",""],["文档界面块","多行编辑 · textarea","./blocks.html#block-textarea",""],["文档界面块","图库 · imageGallery","./blocks.html#block-imageGallery",""],["文档界面块","空状态 · empty","./blocks.html#block-empty",""],["界面与样式","Markdown 样式","./styles.html","静态样式在清单声明，动态样式通过 SDK 注入。两者都限定在 Markdown 内容内，不影响设置和工具栏。后启用的插件遵循 CSS 层叠，禁用后全部撤销。"],["Markdown 样式","注入一条样式","./styles.html#section-1",""],["Markdown 样式","哪些样式可以生效","./styles.html#section-2",""],["发布与维护","打包与分发","./distribution.html","在插件项目根目录运行命令。打开 releases/plugins/，在 MokiDown 的插件设置中导入生成的 .mokiplugin.json 文件。确认权限后启用插件，再用示例文档验证一次。"],["打包与分发","构建安装包","./distribution.html#section-1",""],["打包与分发","准备更新目录","./distribution.html#section-2",""],["打包与分发","管理后续更新","./distribution.html#section-3",""],["发布与维护","排查问题","./troubleshooting.html","文件读写仅在授权目录内进行，不能逃逸路径或覆盖未保存的编辑器内容。网络 API 仅访问配置的服务地址，RPC 默认超时 35 秒。通知每插件每 10 秒最多 8 条，展示 1.5–10 秒。版本源上限 100 项。文件列表 SVG 由宿主清理。"],["排查问题","对照错误码","./troubleshooting.html#section-1",""],["排查问题","运行限制","./troubleshooting.html#section-2",""],["API 参考","SDK 方法与权限","./api.html","SDK 2.6.0 使用 apiVersion: 1。sdk.sdkVersion 是构建插件时的 SDK 版本。宿主支持的版本与能力由 sdk.context() 提供。每组接口右侧列出清单需要的权限。示例中的 sdk 来自回调作用域，可以写成 async ({ api: sdk }) "],["SDK 方法与权限","文档快照","./api.html#cap-editor.documents",""],["SDK 方法与权限","内联补全与编辑器设置","./api.html#cap-editor.inlineCompletion",""],["SDK 方法与权限","选区读取","./api.html#cap-editor.selection",""],["SDK 方法与权限","文本编辑与定位","./api.html#cap-editor.edit",""],["SDK 方法与权限","差异与版本","./api.html#cap-editor.diff",""],["SDK 方法与权限","Markdown 语法与分析","./api.html#cap-markdown.syntax",""],["SDK 方法与权限","自定义语言与高亮","./api.html#cap-languages.register",""],["SDK 方法与权限","自定义文档视图","./api.html#cap-ui.customEditors",""],["SDK 方法与权限","授权目录","./api.html#cap-workspace.files",""],["SDK 方法与权限","文件移动记录","./api.html#cap-workspace.moves",""],["SDK 方法与权限","文件写入","./api.html#cap-workspace.write",""],["SDK 方法与权限","插件存储","./api.html#cap-storage.manage",""],["SDK 方法与权限","服务请求","./api.html#cap-network.request",""],["SDK 方法与权限","剪贴板写入","./api.html#cap-clipboard.write",""],["SDK 方法与权限","命令","./api.html#cap-commands.register",""],["SDK 方法与权限","状态与任务","./api.html#cap-ui.status",""],["SDK 方法与权限","界面插槽","./api.html#cap-ui.slots",""],["SDK 方法与权限","文件列表显示","./api.html#cap-ui.filePresentation",""],["SDK 方法与权限","文件图标与标记","./api.html#cap-ui.files",""],["SDK 方法与权限","编辑器通知","./api.html#cap-ui.notifications",""],["SDK 方法与权限","Markdown 样式","./api.html#cap-styles.markdown",""],["SDK 方法与权限","主题与生命周期","./api.html#cap-host.theme",""],["SDK 方法与权限","插件配置","./api.html#cap-configuration.read",""],["API","sdk.editor.getActiveDocument()","./api.html#api-editor.getActiveDocument","需要 editor.read。读取活动文档及其未保存内容，没有活动文档时返回 null。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.getDocument(documentId)","./api.html#api-editor.getDocument","需要 editor.read。按标签标识读取正文快照，无需切换标签。文档不存在时返回 null。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.listDocuments()","./api.html#api-editor.listDocuments","需要 editor.read。按标签顺序返回全部文档元信息，不包含正文。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.readImageAsset(documentId, src)","./api.html#api-editor.readImageAsset","需要 editor.read。相对地址优先按文档目录解析。本地图片超过 16 MiB 时拒绝读取，远程图片地址原样返回。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.onDidSave(callback)","./api.html#api-editor.onDidSave","监听成功保存或另存的文件路径与名称，无需额外权限。事件不含正文。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.onDidChangeDocuments(callback)","./api.html#api-editor.onDidChangeDocuments","需要 editor.read。监听文档列表和元信息变化。若首次通知早于订阅，可调用 listDocuments 获取当前状态。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.onDidChangeContent(callback)","./api.html#api-editor.onDidChangeContent","需要 editor.read。输入暂停 120 毫秒后合并推送仍处于打开状态的文档 ID。需要正文时按 ID 读取最新快照。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.settings.get()","./api.html#api-settings.get","需要 editor.read。读取可迁移的宿主偏好与本机补全设置，不含私密路径和凭据。 sdk.settings 只读宿主设置，插件自身的配置仍由 configuration 管理。"],["API","sdk.settings.getInlineCompletion()","./api.html#api-settings.getInlineCompletion","需要 editor.read。获取与设置页一致的选项。hasKey 只表示桌面端是否保存了密钥。 sdk.settings 只读宿主设置，插件自身的配置仍由 configuration 管理。"],["API","sdk.settings.onDidChangeInlineCompletion(callback)","./api.html#api-settings.onDidChangeInlineCompletion","需要 editor.read。保存设置页或本机配置文件后接收完整选项，返回取消订阅函数。 sdk.settings 只读宿主设置，插件自身的配置仍由 configuration 管理。"],["API","sdk.inlineCompletion.register(definition, provide)","./api.html#api-inlineCompletion.register","需要 editor.read。用户在 AI 设置选中该来源后才调用。仅返回待插入文字，返回 null 放弃，不直接修改正文。 sdk.inlineCompletion 在即时编辑和源码编辑器之间共享内联建议。"],["API","sdk.editor.getSelection(documentId?)","./api.html#api-editor.getSelection","需要 editor.read。读取目标文档的源码选区，缺省时使用活动文档。文档不存在时返回 null，未挂载源码编辑器时拒绝请求。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.focusDocument(documentId)","./api.html#api-editor.focusDocument","需要 editor.write。切换到已打开的标签，找不到文档时拒绝请求。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.setSelection(documentId, expectedChecksum, from, to?)","./api.html#api-editor.setSelection","需要 editor.write。传入当前正文的校验值和从零开始的 UTF-16 半开区间，省略 to 仅移动光标。\n文档已变化、选区越界或没有对应的源码编辑器时拒绝请求。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.reloadDocument(documentId)","./api.html#api-editor.reloadDocument","需要 editor.write 和 workspace.read。从工作区重载已打开文档，成功返回 true，文件已删除时关闭标签并返回 false。\n文档位于工作区外、有未保存修改，或等待期间路径或正文发生变化时，拒绝覆盖。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.applyEdits(documentId, expectedChecksum, edits)","./api.html#api-editor.applyEdits","需要 editor.write。提交 1 至 1000 条基于同一快照的编辑，范围不可重叠。校验值过期或区间非法时整批拒绝。\n可修改源码、活动的 Markdown 即时编辑器或自定义编辑器的文档缓冲，成功返回新正文的校验值。写入磁盘仍需另行保存。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.editDocument(documentId, buildEdits)","./api.html#api-editor.editDocument","读取目标文档，按本次快照构建并提交编辑。需要 editor.read 和 editor.write。空编辑或文档已关闭时返回 null，冲突不自动重试。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.pickImages(options?)","./api.html#api-editor.pickImages","需要 editor.write 或 ui.customEditors。打开系统选图框，默认多选，返回前 20 张，取消时返回空数组。\n传入 documentId 可指定计算相对路径的基准文档，缺省时使用活动标签。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.showDiff(options)","./api.html#api-editor.showDiff","需要 editor.read。打开与指定参考正文的对比，目标文档须已打开。操作命令成功后关闭对比，失败时保留界面。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.editor.showVersions(options)","./api.html#api-editor.showVersions","需要 editor.read。为已打开的文档显示前 100 个版本，省略 path 使用活动文档。\n用户选中时触发版本事件，若条目含 content 则同时打开对比。 sdk.editor 访问已打开的文档及编辑器界面。文档校验值对应当前编辑缓冲，工作区文件校验值则对应磁盘。"],["API","sdk.versions.set(source)","./api.html#api-versions.set","注册或替换指定路径的版本来源。侧栏只保留前 100 条元信息，用户选择后由插件提供正文。 sdk.versions 管理侧栏时间线并接收版本事件，需要 editor.read 权限。"],["API","sdk.versions.remove(path)","./api.html#api-versions.remove","使用提交来源时的原始路径移除该版本列表，其他路径不受影响。 sdk.versions 管理侧栏时间线并接收版本事件，需要 editor.read 权限。"],["API","sdk.versions.onDidSelect(callback)","./api.html#api-versions.onDidSelect","监听侧栏或 editor.showVersions 弹窗中的选择。回调收到版本标识和可选的版本信息。 sdk.versions 管理侧栏时间线并接收版本事件，需要 editor.read 权限。"],["API","sdk.versions.onDidRequestRefresh(callback)","./api.html#api-versions.onDidRequestRefresh","用户点击侧栏的刷新按钮时触发。回调不含路径，可重读当前文档并更新版本列表。 sdk.versions 管理侧栏时间线并接收版本事件，需要 editor.read 权限。"],["API","sdk.markdown.analyze(text)","./api.html#api-markdown.analyze","使用宿主解析器返回顶层 mdast 节点、目录、折叠区间和围栏。行号从 1 开始，每次最多 512 Ki 个 UTF-16 码元。 sdk.markdown 仅分析传入的字符串，不读取文档或磁盘，无需额外权限。"],["API","sdk.markdown.languages()","./api.html#api-markdown.languages","返回当前宿主 Prism 已注册的预览语言和别名。图表与知识树由独立渲染器处理。 sdk.markdown 仅分析传入的字符串，不读取文档或磁盘，无需额外权限。"],["API","sdk.languages.register(definition)","./api.html#api-languages.register","注册分词器、配色和扩展名映射。定义无效时请求失败，成功后返回仅用于本次注册的注销函数。 sdk.languages 管理插件提供的 Monaco 语言，需要 languages 权限。"],["API","sdk.languages.remove(id)","./api.html#api-languages.remove","按语言标识移除本插件的贡献。重复调用仍返回 true，宿主可保留 Monaco 内部已登记的语言标识。 sdk.languages 管理插件提供的 Monaco 语言，需要 languages 权限。"],["API","sdk.ui.palette","./api.html#api-ui.palette","薄涂、徽章与选项共用的宿主颜色名称，渲染时解析。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.highlight(token, color, fontStyle?)","./api.html#api-ui.highlight","为语言分词标记构造一条浅深主题配色规则。具体色值由宿主解析。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.dye(parts, marks)","./api.html#api-ui.dye","将有序文本片段转换为代码块的文本和薄涂标记，按色表顺序返回已用图例，未匹配的片段保留原文。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.empty(description, options?)","./api.html#api-ui.empty","生成可带双主题插图和操作按钮的空状态块。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.mask(label, source?)","./api.html#api-ui.mask","生成图库遮罩字段，清空 src。省略 source 时不加载图片，指定时仅显示模糊缩略图。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.markdown(text, options?)","./api.html#api-ui.markdown","使用宿主预览的 Markdown 语法和当前样式渲染只读内容。普通链接可回传地址，代码不会执行。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.components","./api.html#api-ui.components","当前 SDK 认识的控件名，只读。实际可用的控件还取决于宿主版本。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.ui.component(name, props?, children?)","./api.html#api-ui.component","创建组件节点，将 props.id 提升为节点的 id。名称未知时同步抛出 TypeError。 sdk.ui 与模块导出的 ui 共用同一套控件构造工具。"],["API","sdk.customEditors.registerView(definition)","./api.html#api-customEditors.registerView","注册带 render 和可选 onAction 的原生视图，自动分派首帧与控件事件。同一文档只提交最新一轮渲染结果。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.refreshView(viewId, documentId)","./api.html#api-customEditors.refreshView","重新调用指定视图的 render，回调可用 documentId 获取最新内容。未注册、已关闭或结果过期时返回 false。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.register(definition)","./api.html#api-customEditors.register","注册或替换视图，成功返回注销函数。同名 UI 视图更新保留文档模型，改为 HTML 时释放该视图的全部模型。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.remove(id)","./api.html#api-customEditors.remove","注销当前插件的指定视图并释放对应模型，重复移除仍返回 true。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.setViewModel(viewId, documentId, viewModel)","./api.html#api-customEditors.setViewModel","按视图和文档标识替换完整 UI 模型，后台标签也可更新。文档已关闭或没有对应 UI 注册时返回 false。\n文档关闭、视图注销或插件停用会释放相关模型。异步更新应沿用原消息中的 documentId。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.postMessage(message)","./api.html#api-customEditors.postMessage","向已挂载的 HTML 视图发送消息。省略 documentId 或传 null 时广播给本插件的同名视图。\n返回值仅表示是否匹配已挂载视图。页面尚未就绪时可能忽略消息。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.postMessage(viewId, documentId, payload)","./api.html#api-customEditors.postMessage-2","按位置参数发送 HTML 视图消息，语义与对象形式相同。向所有同名视图广播时将 documentId 设为 null。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.customEditors.onDidReceiveMessage(callback)","./api.html#api-customEditors.onDidReceiveMessage","监听自定义视图消息。UI 视图使用 PluginUiMessage，HTML 视图通过 window.mokidownView.postMessage 发送自定义载荷。 sdk.customEditors 管理宿主 UI 或隔离 HTML 视图，需要 ui.customEditors 权限。建议先订阅消息再注册，避免错过首次渲染。"],["API","sdk.workspace.list(path?)","./api.html#api-workspace.list","需要 workspace.read。列出目录直属条目，省略路径时列根目录。跳过点号开头的名称和符号链接。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.workspace.read(path)","./api.html#api-workspace.read","需要 workspace.read。读取磁盘上的 UTF-8 文本及其校验值。文件不存在时两项均为 null，空文件的正文为空字符串。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.workspace.moves()","./api.html#api-workspace.moves","需要 workspace.read。按发生顺序返回最近的文件移动，仅包含两端都在授权范围内的相对路径。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.workspace.move(path, destination, expectedHash)","./api.html#api-workspace.move","需要 workspace.write。移动到未占用的相对路径，同时迁移本地历史。要求源摘要匹配且没有未保存的编辑。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.workspace.write(path, content, expectedHash?)","./api.html#api-workspace.write","需要 workspace.write。新建文件可省略 expectedHash，覆盖时传入 workspace.read 的 checksum。\n宿主按需创建父目录并原子写入。磁盘版本不符或文档有未保存修改时拒绝覆盖。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.workspace.delete(path, expectedHash)","./api.html#api-workspace.delete","需要 workspace.write。用 workspace.read 返回的校验值删除磁盘文件。版本不符或存在未保存修改时拒绝删除。 sdk.workspace 访问用户授权的工作区。路径相对于工作区根目录，以 / 分隔，不能含空路径段、点目录或上级目录。\n单文件读写和删除限清单声明的扩展名，文件和写入内容的上限均为 32 MiB。"],["API","sdk.storage.get(key)","./api.html#api-storage.get","按键读取保存的 JSON 值。键不存在时返回 undefined。 sdk.storage 按插件标识隔离的持久存储，需要 storage 权限。键长为 1 至 80，只接受英文字母、数字、下划线、点和短横线。"],["API","sdk.storage.set(key, value)","./api.html#api-storage.set","覆盖指定键并持久化，保存成功返回 true。值须能序列化为 JSON，序列化后最多 16777216 个 UTF-16 码元。 sdk.storage 按插件标识隔离的持久存储，需要 storage 权限。键长为 1 至 80，只接受英文字母、数字、下划线、点和短横线。"],["API","sdk.storage.keys()","./api.html#api-storage.keys","列出当前插件存储中符合键名规则的所有键，不读取对应的值。 sdk.storage 按插件标识隔离的持久存储，需要 storage 权限。键长为 1 至 80，只接受英文字母、数字、下划线、点和短横线。"],["API","sdk.storage.delete(key)","./api.html#api-storage.delete","删除指定键并保存。返回是否实际移除了该键，存储失败时拒绝请求。 sdk.storage 按插件标识隔离的持久存储，需要 storage 权限。键长为 1 至 80，只接受英文字母、数字、下划线、点和短横线。"],["API","sdk.net.request(path, options?)","./api.html#api-net.request","path 以单个 / 开头，相对于配置的服务目录解析。默认 GET，请求体按 JSON 编码。\n请求体和响应体各限 4 MiB，网络等待上限为 30 秒。重定向、非 JSON 响应和网络故障会使请求失败。\n传 signal 可停止等待并请求宿主取消传输，已到达服务端的操作无法撤回。其他响应即使是 HTTP 错误状态也会返回 status 和 data，请自行判断是否成功。 sdk.net 通过宿主访问已配置的服务，需要 network 权限和有效连接配置。凭据由宿主附加。"],["API","sdk.clipboard.writeText(text)","./api.html#api-clipboard.writeText","将纯文本写入剪贴板。成功返回 true，剪贴板不可用或系统拒绝写入时请求失败。 sdk.clipboard 写入系统剪贴板，需要 clipboard.write 权限。"],["API","sdk.commands.register(command)","./api.html#api-commands.register","将命令标识、标题和本地处理器一起声明。仅标识和标题发送到宿主。 sdk.commands 注册供本插件的状态栏、任务或对比操作调用的命令，需要 commands 权限。"],["API","sdk.commands.register(id, title, callback)","./api.html#api-commands.register-2","注册命令并返回注销函数。命令标识遵循 StatusAction.id 的格式，回调可同步返回或返回 Promise。\n宿主请求回执时，结果必须可结构化克隆。抛出异常或拒绝 Promise 会使本次命令失败。 sdk.commands 注册供本插件的状态栏、任务或对比操作调用的命令，需要 commands 权限。"],["API","sdk.statusBar.set(id, item)","./api.html#api-statusBar.set","按标识新增或替换状态项。标识格式与 StatusAction.id 一致，图标或操作列表校验失败时保留上一项。 sdk.statusBar 在宿主状态栏展示文字、图标和文档操作，需要 ui.statusBar 权限。"],["API","sdk.statusBar.remove(id)","./api.html#api-statusBar.remove","移除本插件指定的状态项，不会注销关联命令。 sdk.statusBar 在宿主状态栏展示文字、图标和文档操作，需要 ui.statusBar 权限。"],["API","sdk.tasks.set(id, task)","./api.html#api-tasks.set","新增或更新任务。标识格式与 StatusAction.id 一致，只有 reveal 为 true 时才主动打开任务面板。 sdk.tasks 管理任务面板中的插件任务，与状态栏共用 ui.statusBar 权限。"],["API","sdk.tasks.remove(id)","./api.html#api-tasks.remove","从任务面板移除指定项。若有对应后台操作，插件须自行停止它。 sdk.tasks 管理任务面板中的插件任务，与状态栏共用 ui.statusBar 权限。"],["API","sdk.slots.set(id, slot)","./api.html#api-slots.set","按标识新增或整体替换一个控件组。校验失败保留原组，目标文档已关闭时返回 false。 sdk.slots 在固定位置复用宿主控件，需要 ui.slots 权限。交互命令还需 commands 权限。"],["API","sdk.slots.remove(id)","./api.html#api-slots.remove","移除当前插件的控件组，不影响命令注册。 sdk.slots 在固定位置复用宿主控件，需要 ui.slots 权限。交互命令还需 commands 权限。"],["API","sdk.filePresentation.register(definition, callback)","./api.html#api-filePresentation.register","注册文件展示回调。扩展名须与清单的 fileExtensions 有交集，只有匹配项会交给回调。\n声明此权限的插件须在启动后的 12 秒内完成至少一次注册。首批文件可能早于注册回执到达。 sdk.filePresentation 根据文件头或搜索上下文添加徽章、隐藏文件，需要 ui.filePresentation 权限。"],["API","sdk.filePresentation.refresh(id)","./api.html#api-filePresentation.refresh","请求宿主重新计算该提供者负责的文件展示。返回 true 表示请求已处理，不等待各批次结果。 sdk.filePresentation 根据文件头或搜索上下文添加徽章、隐藏文件，需要 ui.filePresentation 权限。"],["API","sdk.fileIcons.set(id, item)","./api.html#api-fileIcons.set","新增或替换一项图标匹配规则。标识格式与 StatusAction.id 一致，静态 SVG 校验失败时拒绝请求。 sdk.fileIcons 提供文件类型图标，需要 ui.fileIcons 权限。"],["API","sdk.fileIcons.remove(id)","./api.html#api-fileIcons.remove","按标识移除文件图标规则，保留其他插件和本插件的其他规则。 sdk.fileIcons 提供文件类型图标，需要 ui.fileIcons 权限。"],["API","sdk.fileBadges.set(id, item)","./api.html#api-fileBadges.set","新增或替换一项文件标记，标识格式与 StatusAction.id 一致。title 可为图标补充悬停说明。 sdk.fileBadges 提供文件列表的静态 SVG 标记，与文件图标共用 ui.fileIcons 权限。"],["API","sdk.fileBadges.remove(id)","./api.html#api-fileBadges.remove","按标识撤销静态文件标记，不影响文件展示提供者生成的文字徽章。 sdk.fileBadges 提供文件列表的静态 SVG 标记，与文件图标共用 ui.fileIcons 权限。"],["API","sdk.notifications.show(message, options?)","./api.html#api-notifications.show","显示以插件名为标题的通知，正文最多 500 个 UTF-16 码元。duration 单位为毫秒，默认 4000，范围 1500 至 10000。\n每个会话在 10 秒内最多发送 8 条，超过限制时请求以 RATE_LIMITED 失败。 sdk.notifications 使用宿主通知中心，需要 ui.notifications 权限。"],["API","sdk.styles.setMarkdown(id, css)","./api.html#api-styles.setMarkdown","新增或替换本插件的样式，id 以小写字母或数字开头，仅含小写字母、数字、点和短横线，最长 80。\n样式文本最多 131072 个 UTF-16 码元。支持普通规则、`@media` 和 `@supports`，拒绝外部资源和未展开的嵌套规则。 sdk.styles 管理限定在 Markdown 内容区的样式，需要 styles.markdown 权限。"],["API","sdk.styles.remove(id)","./api.html#api-styles.remove","按标识撤销一项样式。插件停用时宿主会一并清除剩余样式。 sdk.styles 管理限定在 Markdown 内容区的样式，需要 styles.markdown 权限。"],["API","sdk.apiVersion","./api.html#api-apiVersion","当前客户端使用的消息协议版本。"],["API","sdk.sdkVersion","./api.html#api-sdkVersion","插件打包时的 SDK 版本。检查宿主能力时请使用 context 或 capabilities。"],["API","sdk.signal","./api.html#api-signal","停止时先于清理回调触发。异步操作可监听此信号，避免停用后再提交结果。"],["API","sdk.rpc(method, args?)","./api.html#api-rpc","通过端口调用完整的宿主方法名。参数须可结构化克隆，结果类型 T 由调用方确认。常规操作优先使用对应命名空间。"],["API","sdk.context()","./api.html#api-context","读取当前宿主的版本、授权、连接状态和主题。无需额外权限，不返回凭据或工作区绝对路径。"],["API","sdk.on<K>(name, callback)","./api.html#api-on","按事件名订阅已知载荷类型。同一事件重复订阅同一函数时仅最后一次有效。取消订阅不会中止已开始的回调。"],["API","sdk.on(name, callback)","./api.html#api-on-2","按字符串订阅扩展事件。回调应先检查未知载荷的结构，再读取具体字段。"],["API","sdk.onDispose<T>(callback)","./api.html#api-onDispose","登记本地资源清理函数并返回该函数本身。停用后登记会立即执行。清理时请勿依赖新的宿主请求。"],["API","sdk.dispose()","./api.html#api-dispose","立即中止 signal、关闭端口并以 PLUGIN_STOPPED 拒绝未完成和后续请求，再逆序调用清理函数。可重复调用。"],["API","sdk.capabilities.get()","./api.html#api-capabilities.get","返回当前插件的可用能力名称列表，旧宿主未提供列表时返回空数组。 sdk.capabilities 从宿主查询当前会话可用的能力，无需额外权限。"],["API","sdk.capabilities.has(name)","./api.html#api-capabilities.has","按能力全名判断是否可用，例如 editor.selection。缺少对应权限时也会返回 false。 sdk.capabilities 从宿主查询当前会话可用的能力，无需额外权限。"],["API","sdk.theme.get()","./api.html#api-theme.get","取得当前主题，可用于首次渲染。 sdk.theme 读取或订阅宿主的实际主题，无需额外权限。"],["API","sdk.theme.tokens()","./api.html#api-theme.tokens","读取当前宿主公共 CSS 变量快照，键带双短横线。原生组件直接继承样式，无需调用。 sdk.theme 读取或订阅宿主的实际主题，无需额外权限。"],["API","sdk.theme.onDidChange(callback)","./api.html#api-theme.onDidChange","仅在主题发生切换时通知，订阅时不补发初值。 sdk.theme 读取或订阅宿主的实际主题，无需额外权限。"],["API","sdk.configuration.get()","./api.html#api-configuration.get","读取完整公开配置。未设置的字段采用清单默认值，没有默认值时返回 null。 sdk.configuration 读取或更新本插件清单声明的公开配置。无需额外权限。密钥和授权目录不会出现在返回值或变更事件中。"],["API","sdk.configuration.update(patch)","./api.html#api-configuration.update","按键合并普通字段并返回最新公开配置。宿主忽略未声明、不可修改或不符合选项约束的值。连接参数须由用户修改。 sdk.configuration 读取或更新本插件清单声明的公开配置。无需额外权限。密钥和授权目录不会出现在返回值或变更事件中。"],["API","sdk.configuration.onDidChange(callback)","./api.html#api-configuration.onDidChange","监听普通设置变化，每次收到完整公开配置。服务地址、工作区或凭据变动会重启插件，旧订阅随会话释放。 sdk.configuration 读取或更新本插件清单声明的公开配置。无需额外权限。密钥和授权目录不会出现在返回值或变更事件中。"],["智能侧栏","编辑区抽屉 EditorDrawer","./component-EditorDrawer.html","将对话、差异和操作放进可收起的面板。点击标题收起，再次点击恢复。文档视图内按容器宽度排版，使用 editor.drawer 插槽时停靠在编辑区右侧。"],["智能侧栏","消息列表 MessageList","./component-MessageList.html","用作气泡和工具反馈的滚动容器。接近底部时跟随新消息，上滚阅读时保持当前位置。"],["智能侧栏","消息气泡 MessageBubble","./component-MessageBubble.html","用户消息靠右，助手回复靠左，系统提示居中。可将文字和操作按钮组合在同一条回复内。"],["智能侧栏","逐字消息 Typewriter","./component-Typewriter.html","每次传入完整文本。保持节点位置不变并追加内容会从已展示部分继续。系统偏好减少动效时立即显示全文。"],["智能侧栏","逐行差异 DiffBlock","./component-DiffBlock.html","传入已经标记的多行文本。行首 + 表示新增，- 表示删除，其余为上下文。缩进放在标记后，组件只负责展示。"],["智能侧栏","消息输入框 MessageComposer","./component-MessageComposer.html","Enter 发送，Shift + Enter 换行，中文输入法确认选词不会提交。设置 loading 可在等待回复时停止任务。"],["宿主绘制","滚动区域 ScrollArea","./component-ScrollArea.html","在文档内部建立独立滚动区，沿用宿主滚动条。用 Tab 聚焦后可以按方向键滚动。横向内容使用 axis=\"x\"，此时不限制高度。"],["宿主绘制","行内薄涂 DyeText","./component-DyeText.html","用宿主笔记的半透明笔触标出一段文字。多个分段可以组合进 Space，长代码与联动图例使用 ui.dye。"],["宿主绘制","原生排版 markdown","./component-block-markdown.html","text 支持标题、链接、引用、列表、任务和 GFM 表格。沿用当前 Markdown 预览样式。链接只发送操作，图片按文档路径解析，原始 HTML 经过净化。"],["宿主绘制","标题 heading","./component-block-heading.html","用 level 指定 1、2、3 级标题。封面可将 align 设为 center，文档状态可附在 badge 中。"],["宿主绘制","页头 header","./component-block-header.html","把标题、标签和常用操作放在同一行。tags 中每个标签有自己的 text 和可选 color，controls 接收一个块数组。"],["宿主绘制","提示 alert","./component-block-alert.html","用 message 说明发生了什么。tone 可选 info、success、warning、error。比如文档过期时，应说明如何取得新内容。"],["宿主绘制","引文 quote","./component-block-quote.html","用 text 保留引文正文。原文需要分行时开启 multiline。"],["宿主绘制","分区 section","./component-block-section.html","把内容放进 children。标题右侧的短标记放在 badge，操作控件放在 extra。分区内的按钮仍通过各自的 id 触发回调。"],["宿主绘制","代码块 codeBlock","./component-block-codeBlock.html","text 是复制时的完整源码，language 决定语言标记和宿主 Prism 语法高亮。自定义高亮时传 tokens，每个片段包含 text 和可选的 dye。将 copyable 设为 false 可隐藏复制按钮。"],["宿主绘制","行内代码 inlineCodes","./component-block-inlineCodes.html","items 里的每条字符串单独展示，适合列出命令名或字段名。多行源码请使用 codeBlock。"],["宿主绘制","标签列表 tagList","./component-block-tagList.html","每项都有 label，可选 color。标签只用于展示，要让用户点选分类时改用 filterBar。"],["宿主绘制","筛选栏 filterBar","./component-block-filterBar.html","selected 指向当前选项的 value，count 可展示各分类数量。选择时收到新的字符串值，修改插件状态后刷新视图，回写 selected。"],["宿主绘制","选择器 select","./component-block-select.html","value 和选项值保持同一类型，数字 1 与字符串 “1” 是两个值。用户选择后，actions.sort 从第二个参数的 value 读取选项。"],["宿主绘制","操作按钮 button","./component-block-button.html","id 决定调用哪个操作。可以把关联记录的编号放入 payload。variant 支持 primary、default、text、danger。和 TSX 的 Button 组件不同，这里的附加数据在 payload 中。"],["宿主绘制","单行编辑 input","./component-block-input.html","value 是初始文本。失焦或回车提交一次，actions.rename 读取 value 并写回记录。需要逐字响应时可使用 Input 组件。"],["宿主绘制","多行编辑 textarea","./component-block-textarea.html","rows 控制可见行数。回车换行，Ctrl 或 ⌘ 加回车提交。回调中的 value 包含所有换行。"],["宿主绘制","图库 imageGallery","./component-block-imageGallery.html","给每张图设置唯一 id 和 src。captionActionId、ratingActionId、tagAddActionId、tagRemoveActionId、deleteActionId 分别指定说明、评级、标签和删除操作。回调通过 itemId 和 meta 定位图片。dropActionId 接收拖入或粘贴的图片，每个文件最多 16 MiB。"],["宿主绘制","空状态 empty","./component-block-empty.html","description 解释为什么没有内容。可用 title 提供标题，art 提供深浅色插图，actions 放置下一步操作。"],["宿主绘制","薄涂与底部图例 ui.dye","./component-block-legend.html","保留代码的完整复制文本，用同一份标记表为分段和底部图例着色。只有实际出现的标记才进入图例。"],["宿主绘制","过滤蒙版 ui.mask","./component-block-mask.html","从同一份图库数据切换两种过滤效果。默认遮罩完全省略图片，模糊模式会读取明确指定的图片并生成小尺寸预览。"],["宿主绘制","工作台插槽 slots","./component-block-slots.html","选择位置，查看同一组宿主控件放在文件列表、编辑区或状态栏时的排列。点击复查按钮可以检查命令参数。"],["宿主绘制","文件行尾 trailing","./component-block-trailing.html","为同一个文件附加两个只读控件。输入关键词可观察筛选前后文件与标记的对应关系。"],["宿主绘制","源码高亮 ui.highlight","./component-block-highlight.html","同一个分词标记配有浅色和深色两种前景。下方色样直接读取生成的规则，可以同时对比两种主题。"],["宿主绘制","公式、脚注与知识树 ui.markdown","./component-block-syntax.html","使用与文档预览相同的语法插件显示 KaTeX 公式、键帽、标记文本、折叠详情和带跳转的知识树。"],["基础与布局","按钮 Button","./component-Button.html","执行一次操作。用 variant 区分主要操作与次要操作，耗时请求期间设置 loading 避免重复提交。"],["基础与布局","行内文本 Text","./component-Text.html","在一行内显示简短字段。适合与输入框并排作为说明。设置 text 与 label 时优先显示 text。"],["基础与布局","段落 Paragraph","./component-Paragraph.html","独立显示一段说明。长文本按容器宽度换行，文本中的 HTML 会按普通字符串显示。"],["基础与布局","标签 Tag","./component-Tag.html","用简短的词标出分类或文档类型。它只展示文本，需要点击筛选时请改用分段选择。"],["基础与布局","间距布局 Space","./component-Space.html","按顺序排列子控件并保留间距。空间不足时可换行，或改为纵向排列。"],["基础与布局","紧凑组合 Compact","./component-Compact.html","将输入框和操作按钮排在一起。子项各自拥有独立的 id，容器只负责布局。"],["基础与布局","浮层表面 FloatingSurface","./component-FloatingSurface.html","给内容使用编辑器的浮层底色与边界。它在当前位置展示，打开、关闭与定位请交给 Popover 或 Modal。"],["基础与布局","应用标识 AppMark","./component-AppMark.html","在关于页或插件说明中显示编辑器标志。宿主决定图形和尺寸。作为操作提示时还应在旁边提供可读文字。"],["输入与选择","单行输入 Input","./component-Input.html","输入文件名、标题等短文本。label 为无障碍名称，placeholder 在没有内容时显示。"],["输入与选择","密码输入 Password","./component-Password.html","仅遮挡界面文字，回调仍然收到原文。真实服务密钥请使用清单的 secret 字段。此处只输入测试数据。"],["输入与选择","多行输入 TextArea","./component-TextArea.html","编辑有换行的内容。需要等失焦再提交时，请使用文档块 textarea。"],["输入与选择","数字输入 InputNumber","./component-InputNumber.html","输入精确数值，或使用增减按钮。max、min 限定范围，step 控制每次增减的幅度。"],["输入与选择","自动补全 AutoComplete","./component-AutoComplete.html","输入期间提供候选值，仍允许输入未列出的字符串。若只接受固定选项，请使用 Select。"],["输入与选择","下拉选择 Select","./component-Select.html","从有限集合中选择一个值。label 提供可读名称，选项的 value 用作稳定标识。"],["输入与选择","开关 Switch","./component-Switch.html","表示立即生效的布尔设置。为没有可见文字的开关提供 label。"],["输入与选择","复选框 Checkbox","./component-Checkbox.html","表示一项独立选择，文字与方框均可点击。多个选择分别提供 id。"],["输入与选择","数值滑块 Slider","./component-Slider.html","在数值区间内拖动。选择小数时给 step 传入正的小数，离散档位使用 StepSlider。"],["输入与选择","分段选择 Segmented","./component-Segmented.html","选项较少时直接平铺。没有 value 时会落到第一个可用选项，已禁用项不可选择。"],["输入与选择","分段切换 SegmentedSwitch","./component-SegmentedSwitch.html","适合快速切换同一位置的视图。试着拖动指示块。插件可在 actions 中记录值并刷新视图。"],["输入与选择","分档滑块 StepSlider","./component-StepSlider.html","只允许在给定档位间切换。沿用分段切换控件，间隔由 options 决定，无需填写 step。"],["输入与选择","色点下拉框 ColoredOptionDropdown","./component-ColoredOptionDropdown.html","在紧凑区域显示当前选项和色点。插件接口保留 label、value 和 disabled，色点使用主题色。"],["输入与选择","树形列表 Tree","./component-Tree.html","使用层级数据展示目录。每个节点的 key 在整棵树中唯一。点击展开箭头查看子节点，再点击标题选择。"],["输入与选择","JSON 编辑器 JsonCodeEditor","./component-JsonCodeEditor.html","编辑一段 JSON 源码。桌面端使用 Monaco，网页示例用轻量代码框练习修改。每次编辑都会产生文本，处理中间状态时要允许暂时不合法的 JSON。"],["颜色与标记","颜色选择器 ColorPicker","./component-ColorPicker.html","点击色块打开调色面板，也可以直接输入十六进制颜色。"],["颜色与标记","内嵌调色面板 ColorPickerPanel","./component-ColorPickerPanel.html","始终展示色板和通道控件。适用于配置页，需要预留足够宽度。"],["颜色与标记","标记颜色 NoteMarkColor","./component-NoteMarkColor.html","适合为标记配置不透明颜色。打开色点，调整后确认。按 Esc 取消本次调整。"],["颜色与标记","徽标 PluginBadge","./component-PluginBadge.html","用短标签展示级别或版本。颜色为六位十六进制值，前面保留井号。"],["颜色与标记","关键词高亮 SearchHighlight","./component-SearchHighlight.html","在原文中高亮首个匹配结果。忽略大小写并保留原始字形。没有匹配时保留原文。"],["弹层与反馈","行内提示 Alert","./component-Alert.html","在相关内容旁说明状态。用 tone 区分信息、成功、警告或错误，description 写出下一步。"],["弹层与反馈","空状态 Empty","./component-Empty.html","列表没有结果时提供具体的下一步。description 优先于 text 和 label。"],["弹层与反馈","悬停提示 Tooltip","./component-Tooltip.html","鼠标悬停时显示 title。提供子控件时以子控件作为触发内容，缺省时显示 text。"],["弹层与反馈","点击气泡 Popover","./component-Popover.html","点击触发按钮展开补充内容。浮层中的子控件可绑定自己的操作。"],["弹层与反馈","对话框 Modal","./component-Modal.html","点击按钮打开对话框。标题和按钮文字分别由 title 和 label 指定。按 Esc 或点关闭按钮退出。"],["弹层与反馈","操作菜单 Dropdown","./component-Dropdown.html","点击展开选项。适合执行多个动作中的一个。若要持续显示当前选择，请使用 Select。"],["弹层与反馈","进度环 TaskRing","./component-TaskRing.html","展示百分比。省略 value 时显示不确定进度，已知数值限制在 0 到 100 之间。"],["弹层与反馈","任务入口 TaskStatusIndicator","./component-TaskStatusIndicator.html","把进度环和任务名称合并成一个入口。下载或安装阶段显示进度，其余阶段显示任务图标。"],["图片","图片 Image","./component-Image.html","显示单张图片，label 描述图片内容。桌面端相对路径按文档目录解析。此处示例使用站点同目录的图片。"],["图片","图片预览组 PreviewGroup","./component-PreviewGroup.html","让多张图片共用预览器。点击其中一张，再用上一张或下一张切换。示例中的第二张图片使用应用图标。"]];
  /** 按标识查找文档控件。 */
  const $ = (id) => document.getElementById(id);
  const root = document.documentElement;
  const page = document.body.dataset.page;
  const params = new URLSearchParams(location.search);
  // 新页沿用上次选择，点击只更新当前代码块，便于并排阅读两种架构。
  for (const block of document.querySelectorAll('.code-block')) {
    const choices = block.querySelectorAll('[data-choose]');
    if (!choices.length) continue;
    /** 在本块内同步文件名、命令参数和选中状态，保留各文件标签的选择。 */
    function selectSource(source) {
      block.dataset.source = source;
      for (const button of choices)
        button.setAttribute('aria-pressed', String(button.dataset.choose === source));
    }
    selectSource(root.dataset.source || 'di');
    for (const button of choices)
      button.addEventListener('click', () => {
        selectSource(button.dataset.choose);
        try {
          localStorage.setItem('mokidown-docs-source', button.dataset.choose);
        } catch {
          // 浏览器禁用存储时仍允许切换当前代码块。
        }
      });
  }
  const embedded = window.parent !== window;
  /** 在站内跳转时保留宿主显示参数。 */
  function localUrl(href) {
    const url = new URL(href, location.href);
    for (const key of ['theme', 'transparent'])
      if (params.has(key)) url.searchParams.set(key, params.get(key));
    return url.href;
  }
  // 兼容旧的章节书签、方法重载和组件分享链接。
  /** 将旧版锚点映射到独立章节。 */
  function legacy() {
    const hash = location.hash.slice(1);
    if (page === 'components' && hash) {
      const link = index.find(([, , href]) => href === './component-' + hash + '.html');
      if (link) {
        location.replace(localUrl(link[2]));
        return true;
      }
    }
    if (page !== 'index') return false;
    const chapter = [
      'structure',
      'manifest',
      'editor',
      'ui',
      'blocks',
      'styles',
      'lifecycle',
      'distribution',
      'troubleshooting',
      'api',
    ].find((id) => id === hash);
    const target = chapter
      ? chapter + '.html'
      : hash === 'components'
        ? 'views.html'
        : /^(api-|cap-)/.test(hash)
          ? 'api.html#' + hash
          : hash.startsWith('block-')
            ? 'blocks.html#' + hash
            : '';
    if (target) {
      location.replace(localUrl('./' + target));
      return true;
    }
    return false;
  }
  if (legacy()) return;

  const themeButton = $('theme-toggle');
  themeButton.setAttribute('aria-pressed', String(root.dataset.theme === 'dark'));
  /** 切换文档配色并更新主题偏好。 */
  themeButton.onclick = () => {
    if (root.dataset.mokiPreviewTheme) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    themeButton.setAttribute('aria-pressed', String(next === 'dark'));
    try {
      localStorage.setItem('mokidown-home-theme', next);
    } catch {
      /* 浏览器可能限制本地存储。 */
    }
    if (params.has('theme')) {
      params.set('theme', next);
      preservePreferences();
      const address = new URL(location.href);
      address.searchParams.set('theme', next);
      history.replaceState(history.state, '', address.href);
    }
  };
  /** 把当前阅读偏好带到目标链接。 */
  function preservePreferences() {
    if (!params.has('theme') && !params.has('transparent')) return;
    for (const a of document.querySelectorAll('a[href*=".html"]')) {
      const url = new URL(a.href, location.href);
      if (
        url.origin === location.origin &&
        url.pathname.startsWith(new URL('./', location.href).pathname)
      )
        a.href = localUrl(a.href);
    }
  }
  preservePreferences();
  /** 切换窄屏目录和遮罩。 */
  function menu(open) {
    $('sidebar').classList.toggle('is-open', open);
    $('scrim').hidden = !open;
    $('menu-toggle').setAttribute('aria-expanded', String(open));
  }
  /** 反转移动目录的展开状态。 */
  $('menu-toggle').onclick = () => menu($('scrim').hidden);
  /** 点按遮罩关闭侧栏。 */
  $('scrim').onclick = () => menu(false);
  document.addEventListener('click', (event) => {
    const a = event.target.closest('a[href]');
    if (!a) return;
    menu(false);
    const url = new URL(a.href, location.href);
    // 站内章节留在当前文档标签，外部链接仍由编辑器的链接偏好处理。
    if (
      embedded &&
      url.origin === location.origin &&
      url.pathname.startsWith(new URL('./', location.href).pathname) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey
    )
      event.stopPropagation();
    if (a.getAttribute('href').startsWith('./') && url.pathname.endsWith('.html'))
      a.href = localUrl(a.href);
  });
  const active = $('sidebar').querySelector('.side-nav [aria-current]');
  if (active)
    $('sidebar').scrollTop = Math.max(0, active.offsetTop - $('sidebar').clientHeight + 105);

  // 同页切换只移动一根滑条，首次展开、字体加载和容器宽度变化时重新测量。
  for (const strip of document.querySelectorAll('.file-tabs, .search-scopes')) {
    const marker = document.createElement('span');
    marker.className = 'tab-marker';
    marker.setAttribute('aria-hidden', 'true');
    strip.append(marker);
    /** 将导航指示条对齐当前选项。 */
    function align() {
      const button = strip.querySelector('[aria-pressed="true"]');
      if (!button?.offsetWidth) return;
      marker.style.transform = 'translateX(' + button.offsetLeft + 'px)';
      marker.style.width = button.offsetWidth + 'px';
      if (!marker.classList.contains('is-ready')) {
        marker.getBoundingClientRect();
        marker.classList.add('is-ready');
      }
    }
    const observer = new ResizeObserver(align);
    for (const button of strip.querySelectorAll('button[aria-pressed]')) observer.observe(button);
    new MutationObserver(align).observe(strip, {
      subtree: true,
      attributeFilter: ['aria-pressed'],
    });
    observer.observe(strip);
    align();
  }

  // 静态章节复用宿主 Tooltip 的样式和箭头，整页只挂载一个提示节点。
  /** 为文档操作统一绑定提示气泡。 */
  function setupTooltips() {
    const tip = document.createElement('div');
    const arrow = document.createElement('div');
    const label = document.createElement('div');
    tip.id = 'docs-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.hidden = true;
    arrow.className = 'moki-ui-tooltip-arrow';
    label.className = 'moki-ui-tooltip-inner';
    tip.append(arrow, label);
    document.body.append(tip);
    let owner, delay;
    const observer = new MutationObserver(place);

    /** 撤下气泡并取消待显示的提示。 */
    function hide() {
      clearTimeout(delay);
      observer.disconnect();
      owner?.removeAttribute('aria-describedby');
      owner = null;
      tip.hidden = true;
    }

    /** 根据目标边界为气泡选择可见位置。 */
    function place() {
      if (!owner?.getClientRects().length) return hide();
      label.textContent = owner.dataset.tooltip || owner.getAttribute('aria-label');
      const rect = owner.getBoundingClientRect();
      const center = rect.left + rect.width / 2;
      tip.className = 'moki-ui-tooltip';
      tip.hidden = false;
      const above = rect.top >= tip.offsetHeight + 14;
      const x = Math.max(
        8,
        Math.min(center - tip.offsetWidth / 2, innerWidth - tip.offsetWidth - 8),
      );
      tip.classList.add('moki-ui-tooltip-placement-' + (above ? 'top' : 'bottom'));
      tip.style.left = x + 'px';
      tip.style.top = (above ? rect.top - tip.offsetHeight - 9 : rect.bottom + 9) + 'px';
      arrow.style.left = Math.max(9, Math.min(center - x, tip.offsetWidth - 9)) + 'px';
      owner.setAttribute('aria-describedby', tip.id);
    }

    /** 展示当前控件的操作说明。 */
    function show(event) {
      if (event.pointerType === 'touch') return;
      const target = event.target.closest('[data-tooltip]');
      if (!target || target === owner) return;
      hide();
      owner = target;
      delay = setTimeout(() => {
        observer.observe(owner, { attributeFilter: ['aria-label', 'data-tooltip'] });
        place();
      }, 100);
    }
    document.addEventListener('pointerover', show);
    document.addEventListener('pointerout', (event) => {
      if (owner?.contains(event.target) && !owner.contains(event.relatedTarget)) hide();
    });
    document.addEventListener('focusin', (event) => {
      if (event.target.matches(':focus-visible')) show(event);
    });
    document.addEventListener('focusout', hide);
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') hide();
    });
    document.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    window.addEventListener('pagehide', hide);
  }
  setupTooltips();

  /** 连接搜索框、分类筛选和键盘导航。 */
  function setupSearch() {
    const box = $('doc-search'),
      field = $('docs-search'),
      panel = $('search-panel');
    const results = $('search-results'),
      trigger = $('search-open'),
      clear = $('search-clear');
    const scopes = box.querySelectorAll('[data-scope]');
    const kinds = {
      guide: ['指南', 'start'],
      component: ['组件', 'package'],
      api: ['API', 'build'],
    };
    const entries = index.map(([group, label, href, note]) => {
      const kind = href.startsWith('./api.html')
        ? 'api'
        : href.startsWith('./component-')
          ? 'component'
          : 'guide';
      const title = label.toLowerCase();
      return {
        group,
        label,
        href,
        note,
        kind,
        title,
        text: (group + ' ' + note + ' ' + kinds[kind][0]).toLowerCase(),
      };
    });
    let selected = -1;
    let scope = 'all';

    /** 移动选中项并确保结果可见。 */
    function choose(position, scroll = true) {
      const items = results.children;
      if (!items.length) return;
      items[selected]?.setAttribute('aria-selected', 'false');
      selected = (position + items.length) % items.length;
      const current = items[selected];
      current.setAttribute('aria-selected', 'true');
      field.setAttribute('aria-activedescendant', current.id);
      if (scroll) current.scrollIntoView?.({ block: 'nearest' });
    }

    const glyphs = [...$('search-icons').content.children];
    /** 为搜索分类选择对应的图形。 */
    function icon(name) {
      return glyphs.find((svg) => svg.classList.contains('glyph-' + name)).cloneNode(true);
    }

    // 用文本节点分段标记命中词，查询内容不作为 HTML 或正则表达式执行。
    /** 标记搜索结果中的命中片段。 */
    function highlight(element, text, words) {
      const lower = text.toLowerCase();
      let offset = 0;
      while (offset < text.length) {
        let position = text.length,
          length = 0;
        for (const word of words) {
          const next = lower.indexOf(word, offset);
          if (next >= 0 && (next < position || (next === position && word.length > length))) {
            position = next;
            length = word.length;
          }
        }
        element.append(text.slice(offset, position));
        if (!length) break;
        const mark = document.createElement('mark');
        mark.textContent = text.slice(position, position + length);
        element.append(mark);
        offset = position + length;
      }
    }

    /** 按关键词和分类重建结果列表。 */
    function render() {
      const query = field.value.trim().toLowerCase();
      const words = query ? query.split(/\s+/) : [];
      const matches = [];
      for (const entry of entries) {
        if (scope !== 'all' && scope !== entry.kind) continue;
        const { title, text, href } = entry;
        if (
          !query &&
          scope === 'all' &&
          ![
            './index.html',
            './scaffold.html',
            './manifest.html',
            './component-Button.html',
            './api.html',
          ].includes(href)
        )
          continue;
        if (!query && scope !== 'all' && href.includes('#') && !href.includes('#api-')) continue;
        let score = 0;
        for (const word of words) {
          if (title === word) score += 20;
          else if (title.startsWith(word) || title.includes('.' + word)) score += 12;
          else if (title.includes(word)) score += 8;
          else if (text.includes(word)) score += 2;
          else {
            score = -1;
            break;
          }
        }
        if (score >= 0) matches.push({ entry, score });
      }
      matches.sort((a, b) => b.score - a.score);
      selected = -1;
      field.removeAttribute('aria-activedescendant');
      results.replaceChildren();
      results.scrollTop = 0;
      clear.hidden = !field.value;
      $('search-count').textContent =
        !query && scope === 'all' ? '快速访问' : matches.length + ' 条结果';
      $('search-empty').hidden = matches.length !== 0;
      for (const [i, { entry }] of matches.entries()) {
        const { label, group, href, note, kind } = entry;
        const row = document.createElement('a');
        row.href = localUrl(href);
        row.id = 'search-hit-' + i;
        row.tabIndex = -1;
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', 'false');
        row.dataset.kind = kind;
        const body = document.createElement('span'),
          name = document.createElement('strong');
        const description = document.createElement('small');
        highlight(name, label, words);
        const context = group === 'API' ? note : [group, note].filter(Boolean).join(' · ');
        const start = Math.max(
          0,
          context
            .toLowerCase()
            .indexOf(words.find((word) => context.toLowerCase().includes(word)) || '') - 16,
        );
        highlight(description, (start ? '…' : '') + context.slice(start, start + 110), words);
        body.append(name, description);
        const category = document.createElement('span');
        category.className = 'search-kind';
        category.textContent = kinds[kind][0];
        row.append(icon(kinds[kind][1]), body, category, icon('enter'));
        /** 随指针移动切换当前候选项。 */
        row.onpointermove = (event) => {
          if (event.pointerType === 'mouse' && selected !== i) choose(i, false);
        };
        /** 打开命中的文档位置。 */
        row.onclick = () => close();
        results.append(row);
      }
      choose(0, false);
    }

    /** 展开搜索列表并同步候选项。 */
    function open() {
      if (!panel.hidden) return;
      menu(false);
      box.classList.add('is-open');
      panel.hidden = false;
      for (const control of [field, trigger]) control.setAttribute('aria-expanded', 'true');
      render();
    }
    /** 收起搜索列表并清理选中状态。 */
    function close(restore = false) {
      if (panel.hidden) return;
      panel.hidden = true;
      box.classList.remove('is-open');
      for (const control of [field, trigger]) control.setAttribute('aria-expanded', 'false');
      field.removeAttribute('aria-activedescendant');
      if (box.contains(document.activeElement)) document.activeElement.blur();
      if (restore && trigger.getClientRects().length) trigger.focus();
    }
    /** 将焦点转到搜索输入框。 */
    function focus() {
      open();
      field.focus({ preventScroll: true });
      field.select();
    }
    if (/Mac|iPhone/.test(navigator.platform)) box.querySelector('kbd').textContent = '⌘ K';
    trigger.onclick = focus;
    /** 从顶栏入口展开文档搜索。 */
    box.querySelector('.search-input').onclick = (event) => {
      if (!event.target.closest('button')) field.focus();
    };
    /** 从窄屏搜索返回文档。 */
    $('search-close').onclick = () => close(true);
    /** 清空搜索词后刷新列表。 */
    clear.onclick = () => {
      field.value = '';
      field.focus();
      render();
    };
    field.onfocus = field.onclick = open;
    /** 输入变化时重新匹配文档。 */
    field.oninput = () => (panel.hidden ? open() : render());
    for (const button of scopes)
      /** 切换检索范围并刷新选中样式。 */
      button.onclick = () => {
        scope = button.dataset.scope;
        for (const item of scopes) item.setAttribute('aria-pressed', String(button === item));
        field.focus({ preventScroll: true });
        render();
      };
    /** 在面板内操作时保持搜索焦点。 */
    panel.onmousedown = (event) => {
      if (!event.target.closest('button')) event.preventDefault();
    };
    document.addEventListener('pointerdown', (event) => {
      if (!box.contains(event.target)) close();
    });
    box.addEventListener('focusout', () => {
      requestAnimationFrame(() => {
        if (!box.contains(document.activeElement)) close();
      });
    });
    document.addEventListener('keydown', (event) => {
      if (event.isComposing || event.defaultPrevented) return;
      if (event.key === 'Escape') {
        menu(false);
        if (!panel.hidden) {
          event.preventDefault();
          close(true);
        }
        return;
      }
      if (event.target === field && !panel.hidden) {
        if (event.key === 'Enter') {
          event.preventDefault();
          results.children[selected]?.click();
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          choose(selected + (event.key === 'ArrowDown' ? 1 : -1));
          return;
        }
      }
      if (
        event.target.isContentEditable ||
        (event.target !== field && /input|textarea|select/i.test(event.target.tagName))
      )
        return;
      if (
        (event.key === '/' && event.target !== field) ||
        ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k')
      ) {
        event.preventDefault();
        focus();
      }
    });
  }
  setupSearch();
  const controlSearch = $('control-search');
  if (controlSearch)
    /** 按控件名称筛选组件目录。 */
    controlSearch.oninput = () => {
      const nav = $('component-nav');
      const query = controlSearch.value.trim().toLowerCase();
      for (const link of nav.querySelectorAll('a'))
        link.hidden = !link.textContent.toLowerCase().includes(query);
      for (const heading of nav.querySelectorAll('.nav-group')) {
        let item = heading.nextElementSibling;
        while (item?.hidden && item.matches('a')) item = item.nextElementSibling;
        heading.hidden = !item?.matches('a');
      }
      $('no-controls').hidden = !nav.querySelector('a:not([hidden])');
      for (const row of document.querySelectorAll('.component-row'))
        row.hidden = !row.querySelector('strong').textContent.toLowerCase().includes(query);
      for (const section of document.querySelectorAll('.guide section'))
        section.hidden = !section.querySelector('.component-row:not([hidden])');
    };
  const apiNav = $('api-nav');
  const outline = $('page-outline');
  const content = $('content');
  /** 判断正文容器是否滚动到底部。 */
  const atBottom = () =>
    content.scrollTop > 0 && content.scrollTop + content.clientHeight >= content.scrollHeight - 1;
  const links = [...(apiNav || outline).querySelectorAll('a')];
  /** 解析页内链接对应的正文节点。 */
  const targetOf = (link) => $(link.hash.slice(1));
  /** 同步目录项的当前位置标记。 */
  function markCurrent(container, link, scroller = container) {
    const previous = container.querySelector('[aria-current]');
    if (previous === link) return;
    previous?.removeAttribute('aria-current');
    if (!link) return;
    link.setAttribute('aria-current', 'location');
    // 只滚动目录自身，避免正文随高亮跳动。
    const box = scroller.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (item.bottom > box.bottom) scroller.scrollTop += item.bottom - box.bottom + 16;
    else if (item.top < box.top) scroller.scrollTop += item.top - box.top - 16;
  }
  /** 根据视口中的章节定位活动链接。 */
  function currentLink(items, fallback) {
    const bottom = atBottom();
    const threshold = content.getBoundingClientRect().top + 72;
    const hashTarget = bottom && $(location.hash.slice(1));
    const atAnchor =
      hashTarget && !hashTarget.closest('[hidden]') && hashTarget.getBoundingClientRect().top >= 0;
    let current;
    for (const link of items) {
      const target = targetOf(link);
      if (!target || link.hidden) continue;
      const top = target.getBoundingClientRect().top;
      if (atAnchor && target.contains(hashTarget)) return link;
      if (top < threshold || (bottom && !atAnchor) || (fallback && !current)) current = link;
    }
    return current;
  }
  // 同一权限下可以有多个 SDK 命名空间。每个签名保留自己的深链接。
  /** 列出当前接口分组的方法入口。 */
  function renderMembers(card) {
    outline.replaceChildren();
    outline.previousElementSibling.hidden = !card;
    if (!card) return;
    for (const section of card.querySelectorAll('.api-methods:not([hidden])')) {
      const name = document.createElement('strong');
      name.textContent = section.querySelector('.api-namespace code')?.textContent || 'sdk';
      outline.append(name);
      const rows = [...section.querySelectorAll('.api-member')];
      for (const row of rows) {
        if (row.hidden) continue;
        const link = document.createElement('a');
        link.href = '#' + row.id;
        link.dataset.tooltip = row.querySelector('summary code').textContent;
        link.textContent = row.dataset.member.split('.').at(-1);
        const variants = rows.filter((other) => other.dataset.member === row.dataset.member);
        if (variants.length > 1) link.textContent += ' · ' + (variants.indexOf(row) + 1);
        outline.append(link);
      }
    }
  }
  let pending;
  let currentGroup;
  /** 按正文滚动位置同步两侧目录。 */
  function update() {
    pending = null;
    if (!apiNav) {
      for (const link of links) link.hidden = !!targetOf(link)?.closest('[hidden]');
      markCurrent(outline, currentLink(links, true));
      return;
    }
    const current = currentLink(links, true);
    if (current !== currentGroup) {
      currentGroup = current;
      renderMembers(current && targetOf(current));
    }
    markCurrent(apiNav, current, $('sidebar'));
    markCurrent(outline, currentLink(outline.querySelectorAll('a'), false));
  }
  /** 将连续的滚动更新合并到下一帧。 */
  const schedule = () => {
    pending ??= requestAnimationFrame(update);
  };
  content.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule);
  new ResizeObserver(schedule).observe(content.querySelector('article, #catalog-entry'));
  schedule();
  const filter = $('api-filter');
  if (filter && apiNav) {
    /** 按输入内容过滤方法列表。 */
    filter.oninput = () => {
      const q = filter.value.trim().toLowerCase();
      /** 检查接口条目能否匹配检索词。 */
      const matches = (text) => text.toLowerCase().includes(q);
      for (const link of links) {
        const card = targetOf(link);
        const all = matches(
          card.dataset.capability +
            ' ' +
            card.querySelector('.api-card-header').textContent +
            ' ' +
            card.querySelector('p').textContent,
        );
        for (const section of card.querySelectorAll('.api-methods')) {
          const group = all || matches(section.querySelector('.api-namespace')?.textContent || '');
          for (const row of section.querySelectorAll('.api-member'))
            row.hidden = !group && !matches(row.textContent);
          section.hidden = !section.querySelector('.api-member:not([hidden])');
        }
        const count = card.querySelectorAll('.api-member:not([hidden])').length;
        card.hidden = link.hidden = count === 0;
        link.querySelector('span').textContent = count;
      }
      for (const group of apiNav.querySelectorAll('section'))
        group.hidden = !group.querySelector('a:not([hidden])');
      const hasResults = links.some((link) => !link.hidden);
      apiNav.hidden = !hasResults;
      $('api-empty').hidden = $('api-nav-empty').hidden = hasResults;
      currentGroup = null;
      // 两栏同步换组，避免筛选后仍能点到上一组的方法。
      if (pending != null) cancelAnimationFrame(pending);
      update();
    };
  }
  /** 展开目标签名并滚动到对应位置。 */
  function jump() {
    if (legacy()) return;
    const target = $(location.hash.slice(1));
    if (!target) return;
    if (target.matches('.api-member, .api-card')) {
      if (target.closest('[hidden]') && filter?.oninput) {
        filter.value = '';
        filter.oninput();
      }
      if (target.matches('.api-member')) target.open = true;
      target.scrollIntoView({ behavior: 'instant' });
      schedule();
    }
  }
  if (apiNav)
    document.addEventListener('click', (event) => {
      const link = event.target.closest('a[href]');
      if (link && link.hash && link.href === location.href && !event.ctrlKey && !event.metaKey)
        jump();
    });
  jump();
  // 首次定位到页尾时，字体加载可能让正文重新换行，浏览器不再停在底部。
  // 仅在原锚点未变且用户没有滚走时校正一次。
  if (apiNav && location.hash && document.fonts) {
    const anchor = $(location.hash.slice(1));
    if (anchor && atBottom()) {
      const initialTop = anchor.getBoundingClientRect().top;
      document.fonts.ready.then(() => {
        if (
          anchor.id === location.hash.slice(1) &&
          Math.abs(anchor.getBoundingClientRect().top - initialTop) < 32
        )
          anchor.scrollIntoView({ behavior: 'instant' });
      });
    }
  }
  window.addEventListener('hashchange', jump);
  window.addEventListener('pageshow', () => {
    filter?.oninput?.();
    schedule();
  });
  for (const tabs of document.querySelectorAll('.file-tabs')) {
    for (const button of tabs.querySelectorAll('[data-tab]'))
      /** 切换代码示例的可见面板。 */
      button.onclick = () => {
        tabs
          .querySelectorAll('[data-tab]')
          .forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
        tabs
          .closest('.code-block')
          .querySelectorAll(tabs.dataset.arch ? 'pre[data-arch=js]' : 'pre')
          .forEach((block, i) => (block.hidden = i !== Number(button.dataset.tab)));
      };
  }
  for (const button of document.querySelectorAll('[data-copy]')) {
    const label = button.getAttribute('aria-label');
    let timer;
    /** 复制链接或当前面板中的源码。 */
    button.onclick = async () => {
      const url = button.dataset.copy;
      const block = button.closest('.code-block');
      const panel =
        block?.querySelector('pre[data-arch="' + block.dataset.source + '"]:not([hidden])') ||
        block?.querySelector('pre:not([hidden])');
      const code = panel?.querySelector('code');
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(url || code.innerText);
        button.classList.add('copied');
        button.setAttribute('aria-label', url ? '已复制链接' : '已复制');
      } catch {
        if (url) {
          const input = document.createElement('input');
          input.readOnly = true;
          input.value = url;
          input.setAttribute('aria-label', '接口链接，按复制快捷键复制');
          const signature = button.previousElementSibling;
          signature.replaceWith(input);
          /** 失去焦点后恢复输入框的展示状态。 */
          input.onblur = () => input.replaceWith(signature);
          input.select();
          return;
        }
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        button.setAttribute('aria-label', '已选中代码');
      }
      timer = setTimeout(() => {
        button.classList.remove('copied');
        button.setAttribute('aria-label', label);
      }, 1600);
    };
  }
})();
