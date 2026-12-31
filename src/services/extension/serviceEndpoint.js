/** 把本机端口或回环地址展开成服务根地址，保留显式协议和反向代理路径。 */
export function normalizeServiceEndpoint(input) {
  let value = String(input ?? '').trim();
  if (!value) return '';
  const port = /^:?(\d{1,5})$/.exec(value);
  if (port) value = 'http://127.0.0.1:' + port[1];
  else if (/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]):\d+(?:\/|$)/i.test(value)) {
    value = 'http://' + value;
  }
  const url = new URL(value);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.port === '0' ||
    url.href.includes('?') ||
    url.href.includes('#')
  )
    throw new Error('Invalid service URL');
  return url.href.replace(/\/+$/, '');
}

/** 只有声明了本机自动连接的插件才会切换认证方式。输入尚未完整时保留普通表单。 */
export function supportsLocalAccess(pkg, endpoint) {
  if (pkg.configuration?.localAccess !== 'auto' || !endpoint) return false;
  try {
    const { hostname } = new URL(normalizeServiceEndpoint(endpoint));
    return (
      hostname === 'localhost' || hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(hostname)
    );
  } catch {
    return false;
  }
}

/** 连接测试和插件请求使用同一套认证选择，手动模式兼容旧版服务。 */
export function serviceAuth(pkg, settings) {
  const local = supportsLocalAccess(pkg, settings.endpoint) && !settings.manualLocalAccess;
  return { credentialId: pkg.id, ...(local ? { localAccess: true } : {}) };
}
