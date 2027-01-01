import { useShallow } from 'zustand/react/shallow';
import useConfigStore from '@store/useConfigStore';

/** 预览、所见即所得及链接悬停共用缩放设置，对比视图可指定独立的排版。 */
export function usePreviewTypography(override) {
  return useConfigStore(
    useShallow(
      (state) =>
        override ?? {
          fontSize: state.previewZoomSync
            ? state.fontSize
            : state.previewFontSize || state.fontSize,
          lineHeight: state.previewZoomSync
            ? state.lineHeight
            : state.previewLineHeight || state.lineHeight,
        },
    ),
  );
}
