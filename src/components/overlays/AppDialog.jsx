import { Modal } from '@components/ui';
import './app-dialog.scss';

/** 为确认框和表单弹窗复用设置面板的背景与间距，保留调用方传入的根节点样式类。 */
export default function AppDialog({ rootClassName = '', ...props }) {
  return <Modal centered {...props} rootClassName={`moki-dialog-root ${rootClassName}`} />;
}
