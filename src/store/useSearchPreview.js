import { create } from 'zustand';

// 导览临时借用实际搜索框，返回其他步骤时仍显示用户原来的查询和范围。
export const useSearchPreview = create(() => ({ preview: null }));
