import { buildStatus, development } from './lib/plugin-wizard.mjs';
import { SDK_VERSION } from '../shared/plugin-api.mjs';
import { createServer } from 'node:http';
import { watch } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { packagePlugin } from './lib/package-plugin.mjs';

/** 在本机启动插件调试服务，返回包地址、重建和关闭接口。调用方结束调试时应释放文件监听和端口。 */
export async function createPluginDevServer(
  directory,
  { port = 3141, watchFiles = true, onBuild } = {},
) {
  const project = resolve(directory);
  let current,
    error,
    building = false,
    again = false,
    stopped = false,
    timer;
  /** 重新构建开发包，失败时保留可用结果。 */
  const rebuild = async () => {
    if (stopped) return;
    if (building) {
      again = true;
      return;
    }
    building = true;
    const start = Date.now();
    try {
      current = await packagePlugin(project);
      error = null;
    } catch (failure) {
      error = failure.message;
    } finally {
      building = false;
      if (!stopped) onBuild?.({ manifest: current?.manifest, error, duration: Date.now() - start });
      if (again && !stopped) {
        again = false;
        await rebuild();
      }
    }
  };
  await rebuild();
  const server = createServer((req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (req.headers.origin) {
      try {
        const origin = new URL(req.headers.origin);
        if (
          !['127.0.0.1', 'localhost', '[::1]'].includes(origin.hostname) &&
          !['tauri:', 'asset:'].includes(origin.protocol) &&
          origin.hostname !== 'tauri.localhost'
        )
          throw Error();
      } catch {
        res.writeHead(403);
        res.end('{}');
        return;
      }
    }
    if (req.method !== 'GET') {
      res.writeHead(405);
      res.end('{}');
      return;
    }
    const path = new URL(req.url, 'http://localhost').pathname;
    if (path === '/health' || path === '/') {
      res.end(
        JSON.stringify({
          sdk: SDK_VERSION,
          version: current?.manifest.version,
          digest: current?.digest,
          building,
          error,
          packagePath: '/package',
        }),
      );
      return;
    }
    if (path !== '/package') {
      res.writeHead(404);
      res.end('{}');
      return;
    }
    if (!current || error) {
      res.writeHead(503);
      res.end(JSON.stringify({ error: error || 'Building' }));
      return;
    }
    res.end(current.text);
  });
  await new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, '127.0.0.1', done);
  });
  let watcher;
  try {
    if (watchFiles)
      watcher = watch(project, { recursive: true }, (_event, name) => {
        if (!name || /(^|[\\/])(node_modules|\.git|releases)([\\/]|$)/.test(name)) return;
        clearTimeout(timer);
        timer = setTimeout(() => void rebuild(), 150);
      });
  } catch (failure) {
    server.close();
    throw failure;
  }
  return {
    url: `http://127.0.0.1:${server.address().port}/package`,
    rebuild,
    /** 关闭监听器与开发服务。 */
    close: async () => {
      stopped = true;
      clearTimeout(timer);
      watcher?.close();
      server.closeAllConnections();
      await new Promise((done) => server.close(done));
    },
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2])
    throw new Error('Usage: npm run plugin:dev -- <plugin-directory> [--port 3141]');
  const index = process.argv.indexOf('--port');
  const port = index < 0 ? 3141 : Number(process.argv[index + 1]);
  let service;
  let initial;
  try {
    service = await createPluginDevServer(process.argv[2], {
      port,
      /** 接收本轮构建状态。 */
      onBuild(result) {
        if (service) buildStatus(result);
        else initial = result;
      },
    });
  } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    console.error(
      '  ×  端口 ' + port + ' 正在使用，请在启动命令后追加 --port 0 自动选择空闲端口。',
    );
    process.exit(1);
  }
  if (initial?.error) {
    await service.close();
    throw new Error(initial.error);
  }
  development(service.url);
  buildStatus(initial);
  let stopping = false;
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.on(signal, async () => {
      if (stopping) return;
      stopping = true;
      await service.close();
    });
}
