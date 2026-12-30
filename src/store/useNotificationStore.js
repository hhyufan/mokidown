/** @file 管理顶部通知队列，支持限时提示、常驻提醒和附加操作。 */

import i18n from '@/i18n';
import { create } from 'zustand';

let notifId = 0;

/** 按添加顺序保存通知，由通知容器负责展示和处理操作按钮。 */
const useNotificationStore = create((set) => ({
  notifications: [],

  /**
   * 添加一条通知。网页演示版会将匹配到的桌面接口错误改为功能限制提示。
   * @param {'success'|'info'|'warning'|'error'} type 通知类型。
   * @param {string} title 通知标题。
   * @param {string} [message=''] 标题下的补充说明。
   * @param {number} [duration=4000] 显示时长，单位为毫秒。小于或等于零时保留到手动关闭。
   * @param {{label:string,run:()=>void}} [action] 可选按钮，点击时执行 run 并关闭通知。
   */
  notify: (type, title, message = '', duration = 4000, action) => {
    // 网页演示版没有 Tauri 运行时，避免直接显示底层调用异常。
    const webDemo = typeof __MOKI_WEB_DEMO__ !== 'undefined' && __MOKI_WEB_DEMO__;
    const technical =
      /invoke|__TAURI_INTERNALS__|File is no longer available|File not found|Cannot read properties of undefined|is not a function/i;
    let nextType = type;
    let nextTitle = title;
    let nextMessage = message;
    if (webDemo && type === 'error' && technical.test(`${title} ${message}`)) {
      nextType = 'info';
      nextTitle = i18n.t('webDemo.title');
      nextMessage = i18n.t('webDemo.desktopRequired');
    }
    const id = ++notifId;
    set((state) => ({
      notifications: [
        ...state.notifications,
        { id, type: nextType, title: nextTitle, message: nextMessage, duration, action },
      ],
    }));
    if (duration > 0) {
      setTimeout(() => {
        set((state) => ({
          notifications: state.notifications.filter((n) => n.id !== id),
        }));
      }, duration);
    }
  },

  /**
   * 从队列中移除通知，重复关闭同一条通知不影响其他项。
   * @param {number} id 通知对象中的唯一编号。
   */
  dismiss: (id) =>
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    })),
}));

export default useNotificationStore;
