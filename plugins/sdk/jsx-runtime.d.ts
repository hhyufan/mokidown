import type { PluginUiBlock, UiComponentName, UiComponentProps } from '@mokidown/sdk';

type Child = PluginUiBlock | string | number | boolean | null | undefined | readonly Child[];
type Props = UiComponentProps & { children?: Child };
/** TSX 标签仅允许宿主支持的控件名，首字母使用小写。 */
export namespace JSX {
  type Element = PluginUiBlock;
  type IntrinsicElements = { [Name in Uncapitalize<UiComponentName>]: Props };
  interface ElementChildrenAttribute {
    children: unknown;
  }
}
/** 将同级控件展开为数组，不创建额外的布局容器。 */
export const Fragment: unique symbol;
/** 将标签与可序列化的属性转换成宿主控件描述。 */
export function jsx(tag: keyof JSX.IntrinsicElements, props: Props): PluginUiBlock;
export { jsx as jsxs };
