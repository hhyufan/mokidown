import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import WindowsFilePicker from './WindowsFilePicker';

/** 使用 WebView 顶层模态窗口，原生管理焦点、Tab 循环和背景不可交互状态。 */
export function showPicker(mode, options) {
  return new Promise((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'moki-picker';
    dialog.setAttribute('aria-labelledby', 'wp-title');
    document.body.append(dialog);
    const root = createRoot(dialog);
    /** 先归还焦点，随后再让原调用方继续读取或保存。 */
    function finish(value) {
      dialog.close();
      root.unmount();
      dialog.remove();
      resolve(value);
    }
    dialog.showModal();
    root.render(createElement(WindowsFilePicker, { dialog, mode, options, finish }));
  });
}
