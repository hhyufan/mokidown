import i18n from '@/i18n';
import { invoke } from '@utils/tauriInvoke';
import { verifyPluginPackage } from '../../shared/plugin-package.mjs';

/** 检查并规范化本地插件开发包地址。仅接受无凭据、查询参数和片段的回环 HTTP 地址，非法输入抛出异常。 */
export function developmentPackageUrl(value) {
  const url = new URL(value);
  if (
    url.protocol !== 'http:' ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(i18n.t('pluginErrors.localDevUrl'));
  return url.href;
}

/** 同一开发会话的热更新和重复连接都不能扩展原有权限，换端口也需要先断开再授权。 */
export function checkDevelopmentPermissions(pkg, previous) {
  if (
    previous &&
    pkg.permissions.some((permission) => !previous.permissions.includes(permission))
  ) {
    throw new Error(i18n.t('pluginErrors.permissionsChanged'));
  }
}

/**
 * 从开发服务器取回并校验插件包。重载时保持插件标识不变，新增权限会中止重载。
 * @param {string} value 本地开发包地址。
 * @param {object} [previous] 已加载的插件清单，提供标识和原有权限集合。
 * @param {object} [options] 自动重载时在开发会话中显示临时离线，手动连接仍记录请求失败。
 * @returns {Promise<object>} 已通过包校验的结果，HTTP 状态非 200 或包校验失败时拒绝。
 */
export async function readDevelopmentPackage(value, previous, { backgroundRead = false } = {}) {
  const url = developmentPackageUrl(value);
  const response = await invoke('extension_http_request', {
    url,
    method: 'GET',
    body: null,
    credentialId: null,
  }, { backgroundRead });
  if (response.status !== 200)
    throw new Error(
      `${i18n.t('pluginErrors.devHttp', { status: response.status })}: ${response.body.slice(0, 300)}`,
    );
  const result = await verifyPluginPackage(response.body, previous ? { id: previous.id } : {});
  checkDevelopmentPermissions(result.pkg, previous);
  return result;
}
