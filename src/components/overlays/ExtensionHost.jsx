/** @file 每个启用的插件使用独立沙箱。宿主负责握手、启动超时、停用和开发会话的更新检查。 */

import { checkPackageUi } from '../../../shared/plugin-ui-policy.mjs';
import i18n from '@/i18n';
import { useEffect, useRef } from 'react';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import useHistoryStore from '@store/useHistoryStore';
import useVersionListStore from '@store/useVersionListStore';
import { createExtensionBridge } from '@/services/extensionBridge';
import { reportExtensionFailure } from '@/services/extension/createHostApi';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import './service-extensions.scss';
import { setPluginStyle, clearPluginStyles } from '@/services/pluginStyles';

const STARTUP_TIMEOUT_MS = 12000;
const DEVELOPMENT_POLL_MS = 1500;

/**
 * 在新建的 iframe 中加载脚本。只接收该窗口的握手消息，并且只移交一次插件端口。
 * @param {import('@/services/extensionBridge').ExtensionEntry} entry 本次会话的清单与连接配置。
 * @param {HTMLIFrameElement} frame 已挂载、仅允许执行脚本的无同源权限沙箱。
 * @returns {() => void} 释放本次会话，重复调用不会影响后来启用的同名插件。
 */
function startSession(entry, frame) {
  const { id, bundledStyles = [], permissions, script } = entry.package;
  try {
    // 持久化的旧包在本版本首次启用前也要按当前 SDK 复查。
    checkPackageUi(entry.package);
    for (const style of bundledStyles) setPluginStyle(id, style.id, style.target, style.css);
    useExtensionStore.getState().setRuntimeError(id, '');
  } catch (error) {
    clearPluginStyles(id);
    reportExtensionFailure(entry, error.message);
    return () => {};
  }

  const runner = new URL('extension-runner.js', document.baseURI);
  const runnerSource = runner.origin === 'null' ? runner.protocol : runner.origin;
  const channel = new MessageChannel();
  const bridge = createExtensionBridge(entry, channel.port1);
  registerPluginSender(id, bridge.send);
  let stopped = false;
  let bootstrapped = false;
  let attached = false;
  let stopWaiting;
  const timer = setTimeout(() => {
    const key = !bootstrapped
      ? 'pluginErrors.runnerTimeout'
      : attached ? 'pluginErrors.providerTimeout' : 'pluginErrors.startTimeout';
    fail(i18n.t(key, { id }));
  }, STARTUP_TIMEOUT_MS);

  /** 取消插件启动超时检测。 */
  function stopStartupWatch() {
    clearTimeout(timer);
    stopWaiting?.();
    stopWaiting = undefined;
  }

  /** 终止当前扩展会话。 */
  function stop() {
    if (stopped) return;
    stopped = true;
    stopStartupWatch();
    window.removeEventListener('message', attach);
    channel.port1.removeEventListener('close', stop);
    // 尚未握手时两个端口都归宿主持有。已移交的端口由插件 SDK 释放。
    if (!attached) channel.port2.close();
    unregisterPluginSender(id);
    bridge.dispose();
    usePluginContributions.getState().clearPlugin(id);
    const history = useHistoryStore.getState();
    if (history.diff?.pluginId === id) history.clearDiff();
    const versions = useVersionListStore.getState();
    if (versions.pluginId === id) versions.close();
    if (frame.isConnected && frame.hasAttribute('srcdoc')) frame.removeAttribute('srcdoc');
  }

  /** 记录插件失败原因并清理。 */
  function fail(message) {
    if (stopped) return;
    stop();
    reportExtensionFailure(entry, message);
  }

  /** 绑定插件与宿主的通信端口。 */
  function attach(event) {
    if (stopped || event.source !== frame.contentWindow) return;
    if (event.data?.type === 'mokidown:extension-error') {
      fail(event.data.message || 'Plugin runtime failed');
      return;
    }
    if (attached) return;
    if (event.data?.type === 'mokidown:extension-runner-ready' && !bootstrapped) {
      bootstrapped = true;
      frame.contentWindow.postMessage({ type: 'mokidown:extension-bootstrap', script }, '*');
      return;
    }
    if (event.data?.type !== 'mokidown:extension-ready') return;
    attached = true;
    if (permissions.includes('ui.filePresentation')) {
      // 首次成功注册即完成启动。后续主动注销提供者不应被误判为启动超时。
      stopWaiting = usePluginContributions.subscribe(({ filePresentations }) => {
        if (filePresentations.some((provider) => provider.pluginId === id)) stopStartupWatch();
      });
    } else stopStartupWatch();
    frame.contentWindow.postMessage({ type: 'mokidown:extension-port' }, '*', [channel.port2]);
  }
  channel.port1.addEventListener('close', stop);
  window.addEventListener('message', attach);
  // StrictMode 会在同一轮中挂载、清理、再挂载。只让最终会话发起导航，
  // 避免 WebView 把中间的空白文档当成最终页面，导致运行器始终无法握手。
  queueMicrotask(() => {
    if (stopped || !frame.isConnected) return;
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${runnerSource} blob:; style-src 'unsafe-inline'; connect-src 'none'; img-src data:;"><script defer src="${runner.href}"></script></head><body></body></html>`;
  });
  return stop;
}

/** 普通设置热更新不会打断脚本。包或连接更换时需使用新窗口，避免接收旧窗口迟到的消息。 */
function ExtensionFrame({ entry }) {
  const ref = useRef(null);
  const latestEntry = useRef(entry);
  latestEntry.current = entry;
  const endpoint = entry.settings?.endpoint || '';
  const workspace = entry.settings?.workspace || '';
  const credentialRevision = entry.credentialRevision || 0;
  const key = JSON.stringify([
    entry.packageDigest,
    entry.package.version,
    entry.development,
    endpoint,
    workspace,
    credentialRevision,
    Boolean(entry.settings?.manualLocalAccess),
  ]);
  useEffect(() => startSession(latestEntry.current, ref.current), [entry.package, key]);
  return (
    <iframe
      key={key}
      ref={ref}
      hidden
      aria-hidden="true"
      tabIndex={-1}
      title={entry.package.name}
      sandbox="allow-scripts"
    />
  );
}

/** 挂载已启用的插件和开发更新会话，开发插件失败时保留更新会话。 */
export default function ExtensionHost() {
  const installed = useExtensionStore((state) => state.installed);
  const sources = useExtensionStore((state) => state.developmentSources);
  const errors = useExtensionStore((state) => state.runtimeErrors);
  const activeSources = sources.filter((source) =>
    installed.some((entry) => entry.package.id === source.id && entry.enabled && entry.development),
  );
  return (
    <>
      {installed
        .filter((entry) => entry.enabled && !(entry.development && errors[entry.package.id]))
        .map((entry) => {
          // 重新连接相同构建时摘要不变，仍须更换窗口以隔离上一会话的握手与错误消息。
          const id = entry.package.id;
          const source = activeSources.find((item) => item.id === id);
          return <ExtensionFrame key={source ? id + ':' + source.token : id} entry={entry} />;
        })}
      {activeSources.map((source) => (
        <DevelopmentSession key={source.token} id={source.id} />
      ))}
    </>
  );
}

/** 上次更新检查完成后再安排下一次，卸载时取消等待，迟到的检查也不会启动新轮询。 */
function DevelopmentSession({ id }) {
  useEffect(() => {
    let stopped = false,
      timer;
    /** 定期检查开发服务更新。 */
    const poll = async () => {
      await useExtensionStore.getState().refreshDevelopment(id);
      if (!stopped) timer = setTimeout(poll, DEVELOPMENT_POLL_MS);
    };
    timer = setTimeout(poll, DEVELOPMENT_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [id]);
  return null;
}
