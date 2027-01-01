/** @file 为宿主元素生成运行时尺寸、位置和主题属性，保留虚拟行与编辑器锚点原有的节点和引用。 */

/**
 * 将样式包装成可在 JSX 中展开的属性，无样式时不覆盖节点已有的 style。
 * @param {import('react').CSSProperties|false|null|undefined} style 当前节点的动态样式。
 * @returns {Object} 含 style 的属性对象，或空对象。
 */
const bind = (style) => (style ? { style } : {});
/** 将不带单位的数值 n 转为像素长度，供 CSS 自定义属性使用。 */
const px = (n) => n + 'px';
/** 为数值 n 补上百分号，传入 25 即为 25%。 */
const percent = (n) => n + '%';
/** 使用矩形的 left、top、width 和 height 定位遮罩，坐标系由定位容器确定。 */
const rect = ({ left, top, width, height }) => bind({ left, top, width, height });
/** 通过 left 和 top 指定位置，定位方式由样式表提供。 */
const position = (left, top) => bind({ left, top });
/** 设置 width 和 height，仅提供宽度时生成正方形。 */
const size = (width, height = width) => bind({ width, height });
/** 直接应用 fontSize 和 lineHeight，数值型行高表示字号倍数。 */
const text = (fontSize, lineHeight) => bind({ fontSize, lineHeight });

/**
 * 各方法通常返回可直接在 JSX 中展开的属性对象，调用方需要自行合并其他 style。
 * rowMetrics 直接返回行样式，供虚拟列表测量后再交给 row。
 */
export const layout = {
  rect,
  position,
  size,
  /** 使用文件图标的轮廓，颜色随工具栏或菜单文字变化。 */
  iconMask: (url, edge) =>
    bind({
      width: edge,
      height: edge,
      display: 'inline-block',
      backgroundColor: 'currentColor',
      mask: `url("${url}") center / contain no-repeat`,
    }),
  text,
  /** 设置宽度 width，数字以像素为单位，也可传 CSS 长度字符串。 */
  width: (width) => bind({ width }),
  /** 设置高度 height，供编辑器、面板和虚拟列表占位元素使用。 */
  height: (height) => bind({ height }),
  /** 按百分比设置宽度，value 为不带单位的数值，允许超出容器宽度。 */
  percentWidth: (value) => bind({ width: percent(value) }),
  /** 设置目标宽度 width，同时限制为父容器宽度以内。 */
  fitWidth: (width) => bind({ width, maxWidth: '100%' }),
  /** 设置 CSS 缩放倍数 zoom，1 表示原始尺寸。 */
  zoom: (zoom) => bind({ zoom }),
  /** 设置不透明度 opacity，0 为完全透明，1 为完全不透明。 */
  opacity: (opacity) => bind({ opacity }),
  /** 写入名为 name 的样式变量，传入的 value 需自行带上必要的单位。 */
  variable: (name, value) => bind({ [name]: value }),
  /** 将颜色或渐变 background 设置为完整背景。 */
  color: (background) => bind({ background }),
  /** 只设置色块的 backgroundColor，保留现有背景图片。 */
  swatch: (backgroundColor) => bind({ backgroundColor }),
  /** 用 left、top 定位取色器滑块，用 background 显示当前颜色。 */
  cursor: (left, top, background) => bind({ left, top, background }),
  /** 设置取色面板的色相角 hue 和去掉透明度后的纯色 color，色相保留两位小数。 */
  picker: (hue, color) =>
    bind({ '--moki-picker-hue': hue.toFixed(2), '--moki-picker-opaque': color }),
  /** 设置 CSS 背景图表达式 value，为空或 none 时不输出样式。 */
  background: (value) => bind(value && value !== 'none' && { backgroundImage: value }),
  /** 将左右两栏的实测像素宽度 left 和 right 绑定到网格，任一为零时沿用默认布局。 */
  columns: ({ left, right }) =>
    bind(left && right && { gridTemplateColumns: px(left) + ' ' + px(right) }),
  /** 以 name 为前缀写入选项数 count 和从零开始的位置 index，支持拖动期间的小数索引。 */
  indicator: (name, count, index) =>
    bind({ ['--' + name + '-count']: count, ['--' + name + '-index']: index }),
  /** 设置紧凑分段控件滑块相对轨道的左偏移 left 和宽度 width，单位为像素。 */
  segmentThumb: (left, width) => bind({ left, width }),
  /** 指定便签标签的宽度 width 和背景 background，宽度按 em 计算以适应字号。 */
  noteLabel: (width, background) => bind({ '--note-label-width': width + 'em', background }),
  /** 将侧栏当前宽度 width 和最小宽度 min 从数字转换成像素变量。 */
  sidebar: (width, min) => bind({ '--sidebar-width': px(width), '--sidebar-min-width': px(min) }),
  /** 根据 bounds 的宽高设置树节点编辑框尺寸，测量完成前不覆盖样式。 */
  editing: (bounds) =>
    bind(
      bounds && { '--tree-edit-width': px(bounds.width), '--tree-edit-height': px(bounds.height) },
    ),
  /** 用 image 的原始宽高计算宽高比及自然宽度，调用方应在图片高度有效后传入。 */
  gallery: (image) =>
    bind(
      image && {
        '--gallery-image-ratio': image.width / image.height,
        '--gallery-natural-width': px(image.width),
      },
    ),
  /**
   * 统一 Markdown 文字和 Mermaid 图表的缩放基准。
   * @param {number} [fontSize=14] 字号，单位为像素。
   * @param {number} [lineHeight=24] 行高，单位为像素，内部换算成倍数。
   * @param {string} [placeholder] 首行占位文本，作为 CSS 字符串写入变量。
   */
  markdown(fontSize, lineHeight, placeholder) {
    const font = fontSize || 14;
    return bind({
      fontSize: px(font),
      lineHeight: (lineHeight || 24) / font,
      '--mermaid-zoom': font / 14,
      '--moki-first-line-placeholder': JSON.stringify(placeholder),
    });
  },
  /**
   * 按指定比例缩放预览框，高度先换算为缩放前的尺寸。
   * @param {number} width 布局宽度，单位为像素。
   * @param {number} height 目标显示高度，单位为像素。
   * @param {number} scale 正的缩放倍数，交由调用方保证有效。
   */
  scaledFrame: (width, height, scale) =>
    bind({
      width: Math.max(1, width),
      height: Math.max(1, height / scale),
      transform: 'scale(' + scale + ')',
    }),
  /**
   * 将阅读器菜单放在锚点上方，保留边距并为菜单预留横向空间。
   * @param {{left:number,top:number}} anchor 锚点在视口内的位置。
   * @param {{innerWidth:number,innerHeight:number}} viewport 所在窗口的可视尺寸。
   */
  menuAbove: (anchor, viewport) =>
    bind({
      left: Math.max(8, Math.min(anchor.left, viewport.innerWidth - 288)),
      bottom: Math.max(8, viewport.innerHeight - anchor.top + 6),
    }),
  /** 设置虚拟画布物理高度 height 与最小宽度 width，尚未测得宽度时铺满容器。 */
  virtualCanvas: (height, width) => bind({ height, minWidth: width || '100%' }),
  /** 为文件选择器设置虚拟列表总高、首行偏移和每行的图标数。 */
  pickerRows: (height, paddingTop, across) =>
    bind({ height, paddingTop, gridTemplateColumns: 'repeat(' + across + ',minmax(0,1fr))' }),
  /**
   * 生成虚拟行的绝对定位样式，内容过长时允许横向扩展。
   * @param {number} top 相对虚拟画布的顶部偏移，单位为像素。
   * @param {number} height 行高，单位为像素。
   * @returns {import('react').CSSProperties} 行样式，可直接作为 VirtualRow 的 metrics。
   */
  rowMetrics: (top, height) => ({
    position: 'absolute',
    top,
    left: 0,
    minWidth: '100%',
    width: 'max-content',
    boxSizing: 'border-box',
    height,
  }),
  /** 将行样式 metrics 与缩进 paddingLeft 合并，full 为真时强制占满容器宽度。 */
  row: (metrics, full, paddingLeft) =>
    bind({ ...metrics, ...(full && { width: '100%' }), paddingLeft }),
  /** 将一组树节点定位在虚拟列表给出的 top 偏移处。 */
  rowGroup: (top) => bind({ top }),
  /** 设置底行的高度 height 和距底部偏移 bottom，偏移默认是零。 */
  pinnedFooter: (height, bottom = 0) => bind({ height, bottom }),
  /** 为行内内容设置左侧缩进 paddingLeft 及高度 height，数字以像素为单位。 */
  indented: (paddingLeft, height) => bind({ paddingLeft, height }),
  /**
   * 为欢迎页装饰字符指定位置和动画参数，时长、偏移和角度均需包含单位。
   * @param {string} left 水平起点。
   * @param {string} top 垂直起点。
   * @param {string} duration 动画周期。
   * @param {string} delay 起始延时，负值表示从周期中途开始。
   * @param {string} dx 水平位移。
   * @param {string} dy 垂直位移。
   * @param {string} tilt 倾斜角度。
   */
  particle: (left, top, duration, delay, dx, dy, tilt) =>
    bind({
      left,
      top,
      '--duration': duration,
      '--delay': delay,
      '--dx': dx,
      '--dy': dy,
      '--tilt': tilt,
    }),
  /**
   * 为浅色和深色主题选择独立图片或并排图集中的对应帧。
   * @param {Object} atlas 资源信息，single 为真时 src 按主题存放独立地址，否则为双格图集地址。
   * @param {'light'|'dark'} frame 当前帧，双格图集左侧为浅色，右侧为深色。
   * @param {{left:string,top:string}} offset 立绘对齐偏移，使用带单位的 CSS 长度。
   */
  sprite: (atlas, frame, offset) =>
    bind({
      backgroundImage: 'url(' + (atlas.single ? atlas.src[frame] : atlas.src) + ')',
      backgroundPosition: !atlas.single && frame === 'dark' ? '100% 0%' : '0% 0%',
      left: offset.left,
      top: offset.top,
    }),
  /** 设置截图画布的留白、圆角和背景，scale 只改变预览，不参与导出尺寸计算。 */
  snapshotStage: (padding, radius, background, scale) =>
    bind({
      transform: scale ? `scale(${scale})` : undefined,
      padding,
      '--snapshot-card-radius': px(radius),
      backgroundImage: background !== 'none' ? background : undefined,
    }),
  /** 将截图卡片宽度 width、圆角 borderRadius 与主题样式 palette 合并，宽度上限为容器宽度。 */
  snapshotCard: (width, borderRadius, palette) =>
    bind({ width, maxWidth: '100%', borderRadius, ...palette }),
  /**
   * 在截图卡片的壁纸上叠加主题底色，未提供壁纸时不生成样式。
   * @param {boolean} dark 深色模式使用深灰色遮罩，浅色模式使用白色。
   * @param {number} transparency 按百分比换算为遮罩的透明通道值，数值越高壁纸越淡。
   * @param {string} [url] 壁纸资源地址。
   */
  snapshotSurface(dark, transparency, url) {
    if (!url) return {};
    const rgb = dark ? '24, 24, 24' : '255, 255, 255';
    const wash = `rgba(${rgb}, ${transparency / 100})`;
    return bind({
      backgroundColor: dark ? '#181818' : '#ffffff',
      backgroundImage: `linear-gradient(${wash}, ${wash}), url(${JSON.stringify(url)})`,
      backgroundSize: 'auto, cover',
      backgroundPosition: 'center, center',
      backgroundRepeat: 'no-repeat, no-repeat',
    });
  },
  /**
   * 为阅读器分别提供可选的壁纸和开篇标题样式。
   * @param {string|false} url 壁纸地址，未启用时传空值。
   * @param {number} opacity 壁纸不透明度，使用 0 到 1 的小数。
   * @param {Object} [preview] 开篇预览的 appearance 排版配置、height 像素高度和 background 背景。
   */
  reader(url, opacity, preview) {
    return bind({
      ...(url && {
        '--moki-background-image': 'url(' + JSON.stringify(url) + ')',
        '--moki-background-opacity': opacity,
      }),
      ...(preview && {
        '--reader-title-font': preview.appearance.fontFamily,
        '--reader-title-size': preview.appearance.fontSize,
        '--reader-title-gap': preview.appearance.gap,
        '--reader-title-padding': preview.appearance.paddingLeft,
        '--reader-opening-header': px(preview.height),
        '--reader-opening-background': preview.background,
      }),
    });
  },
};
