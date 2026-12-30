import { useCallback, useEffect, useMemo, useRef } from 'react';
import useThemeStore from '@store/useThemeStore';
import useExtensionStore from '@store/useExtensionStore';
import usePluginContributions from '@store/usePluginContributions';
import { useEditorBufferContent } from '@hooks/useEditorBufferContent';
import usePreviewFrame from '@hooks/usePreviewFrame';
import { hostThemeTokens } from '@/services/hostThemeTokens';
import { sendToPlugin } from '@utils/pluginBus';
import { registerCustomEditorView } from '@utils/pluginCustomEditorBus';
import { publicPluginConfiguration } from '../../../shared/plugin-api.mjs';
import { sha256 } from '../../../shared/plugin-package.mjs';
import ScrollEdgeShadows from './ScrollEdgeShadows';
import PluginUiBlocks from './PluginUiBlocks';
import './plugin-custom-editor.scss';

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' blob:",
  "style-src 'unsafe-inline'",
  'img-src data: blob: https: http:',
  'font-src data:',
  "connect-src 'none'",
].join('; ');

const BRIDGE_SCRIPT = `<script>(function(){const l=new Set();window.addEventListener('message',function(e){if(e.source!==parent||!e.data||typeof e.data!=='object')return;if((e.data.type==='mokidown:view-init'||e.data.type==='mokidown:view-theme')&&e.data.tokens)for(const [name,value] of Object.entries(e.data.tokens))document.documentElement.style.setProperty(name,value);if(e.data.type==='mokidown:view-theme')document.documentElement.dataset.theme=e.data.theme||'light';if(e.data.type==='mokidown:view-init'&&e.data.theme)document.documentElement.dataset.theme=e.data.theme;l.forEach(function(fn){try{fn(e.data)}catch(err){console.error(err)}});});window.mokidownView={postMessage:function(payload){parent.postMessage({type:'mokidown:view-message',payload:payload},'*');},onMessage:function(fn){l.add(fn);return function(){l.delete(fn);};}};var notify=function(){parent.postMessage({type:'mokidown:view-ready'},'*');};if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',notify,{once:true});else notify();})();</script>`;

/** 构造发往插件的文档快照。 */
function buildViewDocument(html, theme) {
  const source = String(html || '');
  const meta = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${CSP}">`;
  const injection = `${meta}${BRIDGE_SCRIPT}`;
  if (/<head[^>]*>/i.test(source)) {
    return source.replace(/<head([^>]*)>/i, `<head$1>${injection}`);
  }
  if (/<html[^>]*>/i.test(source)) {
    return source.replace(/<html([^>]*)>/i, `<html$1 data-theme="${theme}"><head>${injection}</head>`);
  }
  return `<!doctype html><html data-theme="${theme}"><head>${injection}</head><body>${source}</body></html>`;
}

/** 承载插件声明的原生界面。 */
function NativeUiCustomEditor({ tab, customEditor, className = '', onReady, previewBoundsRef }) {
  const rootRef = useRef(null);
  const viewModel = usePluginContributions(
    (state) => state.customEditorModels[`${customEditor.pluginId}:${customEditor.id}:${tab.id}`] || null,
  );
  const content = useEditorBufferContent(tab.id, tab.content || '', 100);
  const { wallpaperProps } = usePreviewFrame(useRef(null), { transparent: true });

  useEffect(() => {
    onReady?.();
  }, [onReady, tab.id]);

  useEffect(() => {
    sendToPlugin(customEditor.pluginId, {
      type: 'event',
      name: 'customEditorMessage',
      payload: {
        viewId: customEditor.id,
        documentId: tab.id,
        payload: { type: 'viewReady', documentId: tab.id, content },
      },
    });
  }, [content, customEditor.id, customEditor.pluginId, tab.id]);

  /** 转发组件触发的操作。 */
  const handleAction = useCallback(
    (action) => {
      sendToPlugin(customEditor.pluginId, {
        type: 'event',
        name: 'customEditorMessage',
        payload: {
          viewId: customEditor.id,
          documentId: tab.id,
          payload: action,
        },
      });
    },
    [customEditor.id, customEditor.pluginId, tab.id],
  );

  return (
    <section
      ref={rootRef}
      className={`plugin-custom-editor preview-wallpaper editor-scroll-frame ${className}`}
      aria-label={customEditor.title || tab.name}
      {...wallpaperProps}
    >
      <PluginUiBlocks
        viewModel={viewModel}
        documentPath={tab.path}
        onAction={handleAction}
        previewBoundsRef={previewBoundsRef || rootRef}
      />
      <ScrollEdgeShadows selector=".plugin-ui-view" />
    </section>
  );
}

/** 隔离并显示插件网页编辑器。 */
function HtmlFrameCustomEditor({ tab, customEditor, className = '', onReady }) {
  const frameRef = useRef(null);
  const readyRef = useRef(false);

  const theme = useThemeStore((state) => state.theme);
  const entry = useExtensionStore((state) =>
    state.installed.find((item) => item.package.id === customEditor.pluginId),
  );
  const config = useMemo(
    () => (entry ? publicPluginConfiguration(entry.package, entry.settings) : {}),
    [entry],
  );
  const content = useEditorBufferContent(tab.id, tab.content || '', 100);
  const { syncFrameTheme, wallpaperProps } = usePreviewFrame(frameRef, { transparent: true });
  // 主题、壁纸或链接偏好变化会更新同步函数。保留当前页面的握手，只在调用时读取最新设置。
  const latestRef = useRef(null);
  latestRef.current = { tab, content, theme, config, syncFrameTheme, onReady };
  const srcDoc = useMemo(
    () => buildViewDocument(customEditor.html, theme),
    // 仅在插件注册的 HTML 模板变化时重建文档，避免主题或正文更新重置框架。
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customEditor.html, customEditor.id, customEditor.pluginId],
  );

  useEffect(() => {
    readyRef.current = false;
    const unregister = registerCustomEditorView({
      pluginId: customEditor.pluginId,
      viewId: customEditor.id,
      documentId: tab.id,
      /** 向插件框架发送消息。 */
      postMessage: (payload) => {
        if (!readyRef.current) return;
        frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-message', payload }, '*');
      },
    });
    /** 接收并验证插件框架消息。 */
    const onMessage = async (event) => {
      const win = frameRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      if (event.data?.type === 'mokidown:view-ready') {
        readyRef.current = true;
        const snapshot = latestRef.current;
        const checksum = await sha256(snapshot.content);
        if (frameRef.current?.contentWindow !== win) return;
        win.postMessage(
          {
            type: 'mokidown:view-init',
            document: {
              id: snapshot.tab.id,
              path: snapshot.tab.path || null,
              name: snapshot.tab.name,
              content: snapshot.content,
              checksum,
            },
            theme: latestRef.current.theme,
            tokens: hostThemeTokens(),
            config: latestRef.current.config,
          },
          '*',
        );
        latestRef.current.syncFrameTheme();
        latestRef.current.onReady?.();
        return;
      }
      if (event.data?.type === 'mokidown:view-message') {
        sendToPlugin(customEditor.pluginId, {
          type: 'event',
          name: 'customEditorMessage',
          payload: {
            viewId: customEditor.id,
            documentId: tab.id,
            payload: event.data.payload,
          },
        });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      readyRef.current = false;
      unregister();
      window.removeEventListener('message', onMessage);
    };
  }, [customEditor.id, customEditor.pluginId, srcDoc, tab.id]);

  useEffect(() => {
    if (!readyRef.current) return;
    let cancelled = false;
    void sha256(content).then((checksum) => {
      if (cancelled || !readyRef.current) return;
      frameRef.current?.contentWindow?.postMessage(
        {
          type: 'mokidown:view-document',
          document: {
            id: tab.id,
            path: tab.path || null,
            name: tab.name,
            content,
            checksum,
          },
        },
        '*',
      );
    });
    return () => { cancelled = true; };
  }, [content, tab.id, tab.name, tab.path]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-theme', theme, tokens: hostThemeTokens() }, '*');
    syncFrameTheme();
  }, [syncFrameTheme, theme]);

  useEffect(() => {
    if (!readyRef.current) return;
    frameRef.current?.contentWindow?.postMessage({ type: 'mokidown:view-config', config }, '*');
  }, [config]);

  return (
    <section
      className={`plugin-custom-editor preview-wallpaper ${className}`}
      aria-label={customEditor.title || tab.name}
      {...wallpaperProps}
    >
      <iframe
        key={srcDoc}
        ref={frameRef}
        className="plugin-custom-editor__frame"
        title={customEditor.title || tab.name}
        sandbox="allow-scripts"
        srcDoc={srcDoc}
      />
    </section>
  );
}

/** 按插件声明选择宿主渲染的界面或 HTML 框架，两种视图都订阅当前标签页的编辑缓冲区。 */
export default function PluginCustomEditorView(props) {
  if (props.customEditor?.kind === 'ui') {
    return <NativeUiCustomEditor {...props} />;
  }
  // 不同插件可以声明同名视图和相同模板，切换归属时也必须隔离脚本和消息。
  const { customEditor, tab } = props;
  return <HtmlFrameCustomEditor key={`${customEditor.pluginId}:${customEditor.id}:${tab.id}`} {...props} />;
}
