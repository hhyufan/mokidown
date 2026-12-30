import appConfig from '../../vite.config.js';

// 比对期间其他窗口保存文件不应触发页面热更新，预构建缓存也与常规开发会话隔离。
/** 为视觉测试注册专用的预览服务器。 */
export default async function visualServer(env) {
  const config = await appConfig(env);
  return {
    ...config,
    cacheDir: 'node_modules/.vite-visual',
    server: { ...config.server, hmr: false },
  };
}
