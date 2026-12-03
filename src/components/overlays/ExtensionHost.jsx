import i18n from '@/i18n';
import { useEffect, useRef } from 'react';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import useHistoryStore from '@store/useHistoryStore';
import { createExtensionBridge } from '@/services/extensionBridge';
import { registerPluginSender, unregisterPluginSender } from '@utils/pluginBus';
import './service-extensions.scss';
import { setPluginStyle, clearPluginStyles } from '@/services/pluginStyles';

function ExtensionFrame({ entry }) {
  const ref = useRef(null);
  const latestEntry = useRef(entry);
  latestEntry.current = entry;
  const endpoint = entry.settings?.endpoint || '';
  const workspace = entry.settings?.workspace || '';
  const credentialRevision = entry.credentialRevision || 0;
  useEffect(() => {
    const activeEntry = latestEntry.current;
    const frame = ref.current;
    try {
      for (const style of activeEntry.package.bundledStyles || []) setPluginStyle(activeEntry.package.id, style.id, style.target, style.css);
      useExtensionStore.getState().setRuntimeError(activeEntry.package.id, '');
    } catch (error) {
      clearPluginStyles(activeEntry.package.id);
      useExtensionStore.getState().setRuntimeError(activeEntry.package.id, error.message);
      return () => clearPluginStyles(activeEntry.package.id);
    }
    // Each enabled plugin has a disposable, opaque-origin JavaScript realm.
    const runner = new URL('extension-runner.js', document.baseURI);
    const runnerSource = runner.origin === 'null' ? runner.protocol : runner.origin;
    const channel = new MessageChannel();
    const bridge = createExtensionBridge(activeEntry, channel.port1);
    registerPluginSender(activeEntry.package.id, bridge.send);
    let attached = false;
    const failRuntime = (message) => {
      useExtensionStore.getState().setRuntimeError(activeEntry.package.id, message);
      if (!activeEntry.development) useExtensionStore.getState().toggle(activeEntry.package.id, false);
    };
    const providesFilePresentation = activeEntry.package.permissions.includes('ui.filePresentation');
    const startupTimer = setTimeout(() => {
      if (attached && (!providesFilePresentation || usePluginContributions.getState().filePresentations
        .some((provider) => provider.pluginId === activeEntry.package.id))) return;
      failRuntime(i18n.t('pluginErrors.startTimeout'));
    }, 12000);
    const attach = (event) => {
      if (event.source !== frame.contentWindow) return;
      if (event.data?.type === 'mokidown:extension-error') {
        failRuntime(String(event.data.message || 'Plugin runtime failed').slice(0, 500));
        return;
      }
      if (event.data?.type === 'mokidown:extension-runner-ready') {
        frame.contentWindow.postMessage({ type: 'mokidown:extension-bootstrap', script: activeEntry.package.script }, '*');
        return;
      }
      if (attached || event.data?.type !== 'mokidown:extension-ready') return;
      attached = true;
      if (!providesFilePresentation) clearTimeout(startupTimer);
      frame.contentWindow.postMessage({ type: 'mokidown:extension-port' }, '*', [channel.port2]);
    };
    window.addEventListener('message', attach);
    frame.srcdoc = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${runnerSource} blob:; style-src 'unsafe-inline'; connect-src 'none'; img-src data:;"><script defer src="${runner.href}"></script></head><body></body></html>`;
    return () => { clearTimeout(startupTimer); unregisterPluginSender(activeEntry.package.id); usePluginContributions.getState().clearPlugin(activeEntry.package.id); if (useHistoryStore.getState().diff?.pluginId === activeEntry.package.id) useHistoryStore.getState().clearDiff(); clearPluginStyles(activeEntry.package.id); bridge.dispose(); window.removeEventListener('message', attach); frame.srcdoc = ''; };
  }, [entry.package, entry.development, endpoint, workspace, credentialRevision]);
  return <iframe ref={ref} hidden aria-hidden="true" tabIndex={-1} title={entry.package.name} sandbox="allow-scripts" />;
}

export default function ExtensionHost() {
  const installed = useExtensionStore((state) => state.installed);
  const sources = useExtensionStore((state) => state.developmentSources);
  const errors = useExtensionStore((state) => state.runtimeErrors);
  return <>{installed.filter((entry) => entry.enabled && !(entry.development && errors[entry.package.id])).map((entry) => <ExtensionFrame key={entry.package.id} entry={entry} />)}{sources.filter((source) => installed.some((entry) => entry.package.id === source.id && entry.enabled)).map((source) => <DevelopmentSession key={source.token} id={source.id} />)}</>;
}

function DevelopmentSession({ id }) {
  useEffect(() => {
    let stopped = false, timer;
    const poll = async () => {
      await useExtensionStore.getState().refreshDevelopment(id);
      if (!stopped) timer = setTimeout(poll, 1500);
    };
    timer = setTimeout(poll, 1500);
    return () => { stopped = true; clearTimeout(timer); };
  }, [id]);
  return null;
}
