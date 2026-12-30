/** @file 在同一文档窗格中为多个独立图集和插件图片共享预览边界。 */

import { createContext } from 'react';

/**
 * 传递文档窗格的 DOM 引用。默认值 null 允许查看器使用自己的挂载容器。
 * @type {import('react').Context<import('react').RefObject<HTMLElement>|null>}
 */
export const ImagePreviewBounds = createContext(null);
