/** @file 将动态布局直接绑定到原节点，保留引用、键盘焦点顺序和虚拟列表的测量基准。 */

import { forwardRef } from 'react';
import { layout } from './layout';

/**
 * 定位菜单、工具栏或选区手柄。定位方式和坐标参照系由外层样式决定。
 * @param {Object} props 其他属性透传给实际节点，style 由本组件设置。
 * @param {import('react').ElementType} [props.as='div'] 可转发 ref 和 style 的组件或元素。
 * @param {number|string} props.x 左侧偏移，数字为像素。
 * @param {number|string} props.y 顶部偏移，数字为像素。
 * @param {import('react').Ref} ref 指向实际定位节点。
 */
export const Positioned = forwardRef(function Positioned(
  { as: Element = 'div', x, y, ...props },
  ref,
) {
  return <Element ref={ref} {...props} {...layout.position(x, y)} />;
});

/**
 * 将遮罩或提示区域与已测量的目标矩形对齐。
 * @param {Object} props 其余元素属性。
 * @param {import('react').ElementType} [props.as='div'] 目标元素或组件。
 * @param {{left:number,top:number,width:number,height:number}} props.rect 与定位容器处在同一坐标系的矩形。
 * @param {import('react').Ref} ref 指向实际定位节点。
 */
export const Bounds = forwardRef(function Bounds({ as: Element = 'div', rect, ...props }, ref) {
  return <Element ref={ref} {...props} {...layout.rect(rect)} />;
});

/**
 * 让编辑与预览区域使用一致的字号、行距和图表缩放基准。
 * @param {Object} props 其余 div 属性。
 * @param {number} [props.fontSize=14] 文字大小，单位为像素。
 * @param {number} [props.lineHeight=24] 目标行高，单位为像素，内部换算为字号倍数。
 * @param {string} [props.firstLinePlaceholder] 首行为空时的占位文字。
 * @param {import('react').Ref} ref 指向 Markdown 容器。
 */
export const MarkdownViewport = forwardRef(function MarkdownViewport(
  { fontSize, lineHeight, firstLinePlaceholder, ...props },
  ref,
) {
  return (
    <div ref={ref} {...props} {...layout.markdown(fontSize, lineHeight, firstLinePlaceholder)} />
  );
});

/**
 * 为只读文章或插件正文指定排版参数，直接沿用 React 的样式单位。
 * @param {Object} props 其余元素属性。
 * @param {import('react').ElementType} [props.as='div'] 正文元素。
 * @param {number|string} [props.fontSize] 字号，数字为像素。
 * @param {number|string} [props.lineHeight] 行高，数字为字号倍数。
 * @param {import('react').Ref} ref 指向正文节点。
 */
export const TextViewport = forwardRef(function TextViewport(
  { as: Element = 'div', fontSize, lineHeight, ...props },
  ref,
) {
  return <Element ref={ref} {...props} {...layout.text(fontSize, lineHeight)} />;
});

/**
 * 用背景绘制色样，交互式色样可指定 as 为 button。
 * @param {Object} props 其余元素属性。
 * @param {import('react').ElementType} [props.as='span'] 色样元素。
 * @param {string} props.color 可作为 CSS background 的颜色或渐变。
 * @param {import('react').Ref} ref 指向色样节点。
 */
export const Swatch = forwardRef(function Swatch({ as: Element = 'span', color, ...props }, ref) {
  return <Element ref={ref} {...props} {...layout.color(color)} />;
});

/**
 * 绘制取色器的滑块，颜色平面和单轴色条共用。
 * @param {Object} props 其余 div 属性。
 * @param {number|string} props.x 横向位置，可传百分比字符串。
 * @param {number|string} [props.y='50%'] 纵向位置，单轴色条默认居中。
 * @param {string} [props.color] 滑块背景。
 */
export function ColorThumb({ x, y = '50%', color, ...props }) {
  return <div className="moki-color-picker__slider" {...props} {...layout.cursor(x, y, color)} />;
}

/**
 * 按容器宽度的百分比显示进度或缩放内容。
 * @param {Object} props 其余 div 属性。
 * @param {number} props.percent 不带百分号的数值，允许大于 100，取值范围由调用方控制。
 * @param {import('react').Ref} ref 指向宽度变化的元素。
 */
export const PercentWidth = forwardRef(function PercentWidth({ percent, ...props }, ref) {
  return <div ref={ref} {...props} {...layout.percentWidth(percent)} />;
});

/**
 * 将标记颜色传给同一标记下的标签、边框和图例。
 * @param {Object} props 其余元素属性。
 * @param {import('react').ElementType} [props.as='span'] 标记容器。
 * @param {string} props.color 写入 --note-mark-color 的颜色值。
 * @param {import('react').Ref} ref 指向标记容器。
 */
export const ColorMark = forwardRef(function ColorMark(
  { as: Element = 'span', color, ...props },
  ref,
) {
  return <Element ref={ref} {...props} {...layout.variable('--note-mark-color', color)} />;
});

/**
 * 将大纲层级交给样式表计算缩进，可用于单行或嵌套列表。
 * @param {Object} props 其余元素属性。
 * @param {import('react').ElementType} [props.as='div'] 行元素或列表组件。
 * @param {number} props.depth 当前层级，传层数而非像素。
 * @param {import('react').Ref} ref 指向大纲节点。
 */
export const OutlineRow = forwardRef(function OutlineRow(
  { as: Element = 'div', depth, ...props },
  ref,
) {
  return <Element ref={ref} {...props} {...layout.variable('--outline-depth', depth)} />;
});

/**
 * 复用虚拟列表计算的行位置，避免增加影响测量的包裹节点。
 * @param {Object} props 其余 div 属性。
 * @param {import('react').CSSProperties} props.metrics 列表传入的行样式，可由 layout.rowMetrics 生成。
 * @param {boolean} [props.full] 强制行宽与容器一致。
 * @param {number|string} [props.indent] 行左内边距，数字为像素。
 * @param {import('react').Ref} ref 指向参与测量的实际行节点。
 */
export const VirtualRow = forwardRef(function VirtualRow({ metrics, full, indent, ...props }, ref) {
  return <div ref={ref} {...props} {...layout.row(metrics, full, indent)} />;
});

/**
 * 为分段切换和设置导航提供可移动的选中指示器轨道。
 * @param {Object} props 其余 div 属性。
 * @param {string} props.group 样式变量的组名，需与样式表对应。
 * @param {number} props.count 轨道中的选项数。
 * @param {number} props.index 从零开始的选中位置，拖动过程中可使用小数。
 * @param {import('react').Ref} ref 指向轨道容器。
 */
export const IndicatorRail = forwardRef(function IndicatorRail(
  { group, count, index, ...props },
  ref,
) {
  return <div ref={ref} {...props} {...layout.indicator(group, count, index)} />;
});
