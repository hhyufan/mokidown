import { useRef } from 'react';
import MilkdownTooltips from '../editor/MilkdownTooltips';

/**
 * 应用入口在 document.body 就绪后挂载一次，将第三方控件的原生 title 转为统一提示。
 * 覆盖之后动态新增的标题，跳过 iframe 的无障碍名称以及由编辑器自行管理的正文区域。
 * @returns {JSX.Element} 委托使用页面事件和 DOM 变更监听的提示组件，卸载时解除监听。
 */
export default function NativeTitleTooltips() {
  const rootRef = useRef(document.body);
  return <MilkdownTooltips rootRef={rootRef} readOnly nativeOnly />;
}
