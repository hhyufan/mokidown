import { create } from 'zustand';

// 真实控制台仅读取临时展示数据，演示动作留在按需加载的导览模块里。
export const useToolPreview = create(() => ({ preview: null }));
