/** @file 为内置 SVG 路径创建与宿主文字颜色、字号一致的图标组件。 */

import { forwardRef } from 'react';
import { cn } from '../../utils/classNames';
import './icons.scss';

/**
 * 将内部图标资源转换成 React 组件，外层 span 负责可访问名称和事件，SVG 仅用于绘制。
 * @param {string} name 图标名称，用于样式、调试和默认无障碍标签。
 * @param {string[]} paths 路径的 d 属性列表，空项会被跳过。
 * @param {string} [viewBox='64 64 896 896'] 源图标坐标范围。
 * @returns {import('react').ForwardRefExoticComponent} 支持转发外层 span 引用的图标组件。
 */
export function createIcon(name, paths, viewBox = '64 64 896 896') {
  /**
   * 渲染一个图标。装饰性图标可在外层传 aria-hidden。
   * @param {Object} props 其余属性和事件交给外层 span。
   * @param {string} [props.className] 附加类名。
   * @param {boolean} [props.spin] 是否旋转，loading 图标默认始终旋转。
   * @param {import('react').Ref<HTMLSpanElement>} ref 图标外层节点。
   */
  const icon = forwardRef(function Icon({ className, spin, ...props }, ref) {
    return (
      <span
        ref={ref}
        role="img"
        aria-label={name}
        className={cn('moki-ui-icon', 'moki-ui-icon-' + name, className)}
        {...props}
      >
        <svg
          viewBox={viewBox}
          fill="currentColor"
          focusable="false"
          width="1em"
          height="1em"
          data-icon={name}
          aria-hidden="true"
          className={spin || name === 'loading' ? 'moki-ui-spin' : undefined}
        >
          {paths.filter(Boolean).map((d) => (
            <path key={d} d={d} />
          ))}
        </svg>
      </span>
    );
  });
  icon.displayName = name;
  return icon;
}
