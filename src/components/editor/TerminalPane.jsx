import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Channel, invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import useThemeStore from '@store/useThemeStore';
import useEditorStore from '@store/useEditorStore';
import { openExternal } from '@utils/tauriApi';
import { openEditorLink } from '@utils/editorLinks';
import { matchesHotkey } from '@hooks/useHotkeys';
import { isImeComposing } from '@utils/keyboard';
import { readMenuClipboardText } from '@utils/menuClipboard';
import '@xterm/xterm/css/xterm.css';

const ansi = {
  light: {
    black: '#343840',
    red: '#b52a37',
    green: '#27602c',
    yellow: '#765014',
    blue: '#2654a5',
    magenta: '#793989',
    cyan: '#146775',
    white: '#4b5260',
    brightBlack: '#626b78',
    brightRed: '#b63046',
    brightGreen: '#2e6b34',
    brightYellow: '#8a5900',
    brightBlue: '#325bb2',
    brightMagenta: '#853691',
    brightCyan: '#1b6878',
    brightWhite: '#2c2c2e',
  },
  dark: {
    black: '#7b8290',
    red: '#e77581',
    green: '#9bcf79',
    yellow: '#e6be79',
    blue: '#79abef',
    magenta: '#d098e1',
    cyan: '#70c2d0',
    white: '#d4d8df',
    brightBlack: '#a1a8b5',
    brightRed: '#ff96a5',
    brightGreen: '#b5e795',
    brightYellow: '#ffd787',
    brightBlue: '#9cc6ff',
    brightMagenta: '#e9b2f6',
    brightCyan: '#9addec',
    brightWhite: '#f5f5f7',
  },
};

/** 生成与工作区配色一致的终端主题。 */
function terminalTheme(element) {
  const style = getComputedStyle(element);
  const mode = element.ownerDocument.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  return {
    ...ansi[mode],
    // 即使背景完全透明，xterm 仍会用 RGB 通道校正文字对比度。
    background: mode === 'dark' ? '#18181800' : '#ffffff00',
    foreground: style.color,
    cursor: style.getPropertyValue('--code-caret').trim() || style.color,
    cursorAccent: style.getPropertyValue('--surface').trim(),
    selectionBackground: style.getPropertyValue('--selection-bg').trim() || '#4091ff54',
    overviewRulerBorder: '#00000000',
  };
}

/** 为指定工作目录连接 xterm 与原生终端进程。切换面板时保留会话，卸载时停止进程并释放监听。 */
export default function TerminalPane({ active, directory, transcript }) {
  const { t } = useTranslation();
  const theme = useThemeStore((state) => state.theme);
  const preview = transcript != null;
  const hostRef = useRef(null);
  const engineRef = useRef(null);
  const [status, setStatus] = useState({ state: 'starting' });

  useEffect(() => {
    const host = hostRef.current;
    const win = host.ownerDocument.defaultView;
    const style = getComputedStyle(host);
    const term = new Terminal({
      allowTransparency: true,
      cursorBlink: true,
      cursorStyle: 'bar',
      cursorWidth: 2,
      disableStdin: true,
      scrollback: 4000,
      // xterm 6 和 FitAddon 都按概览标尺的宽度为滚动条预留空间。
      overviewRuler: { width: parseFloat(style.getPropertyValue('--moki-scrollbar-size')) || 6 },
      minimumContrastRatio: 4.5,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: style.fontFamily,
      theme: terminalTheme(host),
      ...(/Windows/i.test(navigator.userAgent) ? { windowsPty: { backend: 'conpty' } } : {}),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    // 导览使用单独的只读 xterm，完全绕开 PTY、输入监听、剪贴板和焦点切换。
    if (preview) {
      term.open(host);
      const resize = new ResizeObserver(() => fit.fit());
      resize.observe(host);
      fit.fit();
      engineRef.current = {
        /** 每帧重绘当前演示文本，延迟加载也能直接显示最新进度。 */
        render: (text) => term.write('\x1b[H\x1b[2J' + text),
        /** 同步明暗主题，不重建演示会话。 */
        theme: () => { term.options.theme = terminalTheme(host); },
        /** 清除演示文本，不切换输入焦点。 */
        clear: () => term.reset(),
      };
      return () => {
        resize.disconnect();
        term.dispose();
        engineRef.current = null;
      };
    }
    let hoveredLink = null;
    /** 按用户偏好打开终端网址。 */
    const openLink = (event, uri) => {
      event.preventDefault?.();
      if (!/^https?:\/\//i.test(uri)) return;
      const store = useEditorStore.getState();
      if ((event.ctrlKey || event.metaKey) && event.altKey) {
        store.openWebSplit(uri);
        return;
      }
      if (event.ctrlKey || event.metaKey) {
        store.openWebTab(uri, { activate: Boolean(event.shiftKey) });
        return;
      }
      void openEditorLink(uri).catch((error) =>
        setStatus((previous) => ({ ...previous, error: String(error?.message || error) })),
      );
    };
    // 只让左键触发浏览器打开；右键交给链接菜单。
    /** 确认链接激活手势。 */
    const activateLink = (event, uri) => {
      if (event.button !== 0) return;
      openLink(event, uri);
    };
    const links = new WebLinksAddon(activateLink, {
      /** 标记可打开的网址。 */
      hover: (event, text) => {
        hoveredLink = text;
      },
      /** 撤下网址悬停提示。 */
      leave: () => {
        hoveredLink = null;
      },
    });
    term.options.linkHandler = {
      activate: activateLink,
      /** 显示可导航目标。 */
      hover: (_event, text) => {
        hoveredLink = text;
      },
      /** 清理目标高亮。 */
      leave: () => {
        hoveredLink = null;
      },
    };
    term.loadAddon(links);
    term.open(host);

    /** 卸载终端链接菜单。 */
    const removeLinkMenu = () => host.ownerDocument.querySelector('.terminal-link-menu')?.remove();
    /** 按链接类型创建右键操作。 */
    const openLinkMenu = (anchor, url) => {
      removeLinkMenu();
      const menu = host.ownerDocument.createElement('div');
      menu.className = 'monaco-context-menu editor-context-menu terminal-link-menu';
      menu.setAttribute('role', 'menu');
      menu.style.left = `${Math.min(anchor.clientX, window.innerWidth - 230)}px`;
      menu.style.top = `${Math.min(anchor.clientY, window.innerHeight - 210)}px`;
      const store = useEditorStore.getState();
      const entries = [
        {
          label: t('terminal.link.splitOpen'),
          shortcut: 'Ctrl+Alt+Click',
          /** 在分屏打开网址。 */
          run: () => store.openWebSplit(url),
        },
        {
          label: t('terminal.link.openTab'),
          shortcut: 'Ctrl+Click',
          /** 在后台标签打开网址。 */
          run: () => store.openWebTab(url, { activate: false }),
        },
        {
          label: t('terminal.link.openTabSwitch'),
          shortcut: 'Ctrl+Shift+Click',
          /** 切换到新建网页标签。 */
          run: () => store.openWebTab(url, { activate: true }),
        },
        { separator: true },
        {
          label: t('terminal.link.copy'),
          /** 复制链接地址。 */
          run: () => {
            void navigator.clipboard?.writeText(url).catch(() => {});
          },
        },
        {
          label: t('terminal.link.browser'),
          /** 交给系统浏览器打开。 */
          run: () => {
            void openExternal(url).catch(() => {});
          },
        },
      ];
      for (const entry of entries) {
        if (entry.separator) {
          const separator = host.ownerDocument.createElement('div');
          separator.className = 'monaco-context-menu__sep';
          separator.setAttribute('role', 'separator');
          menu.append(separator);
          continue;
        }
        const button = host.ownerDocument.createElement('button');
        button.type = 'button';
        button.setAttribute('role', 'menuitem');
        button.className = 'monaco-context-menu__item editor-context-menu__item';
        const label = host.ownerDocument.createElement('span');
        label.className = 'monaco-context-menu__label';
        label.textContent = entry.label;
        button.append(label);
        if (entry.shortcut) {
          const shortcut = host.ownerDocument.createElement('span');
          shortcut.className = 'monaco-context-menu__shortcut';
          shortcut.textContent = entry.shortcut;
          button.append(shortcut);
        }
        button.addEventListener('mousedown', (event) => event.preventDefault());
        button.addEventListener('click', () => {
          removeLinkMenu();
          cleanup();
          entry.run();
        });
        menu.append(button);
      }
      host.ownerDocument.body.append(menu);
      /** 点击菜单外部时收起。 */
      const close = (event) => {
        if (!menu.contains(event.target)) {
          removeLinkMenu();
          cleanup();
        }
      };
      /** 响应菜单键盘操作。 */
      const onKey = (event) => {
        if (event.key === 'Escape') {
          removeLinkMenu();
          cleanup();
        }
      };
      /** 释放菜单监听器。 */
      const cleanup = () => {
        host.ownerDocument.removeEventListener('mousedown', close, true);
        host.ownerDocument.removeEventListener('keydown', onKey, true);
      };
      requestAnimationFrame(() => host.ownerDocument.addEventListener('mousedown', close, true));
      host.ownerDocument.addEventListener('keydown', onKey, true);
    };

    /** 阻止默认菜单并选择终端操作。 */
    const onContextMenu = (event) => {
      if (!hoveredLink) return;
      event.preventDefault();
      event.stopPropagation();
      const url = hoveredLink;
      openLinkMenu(event, url);
    };
    host.addEventListener('contextmenu', onContextMenu, true);

    let current;
    let frame = 0;
    let resizeTimer = 0;
    let disposed = false;
    let started = false;
    /** 排除已被替换的终端会话。 */
    const isCurrent = (session) => !disposed && current === session;
    /** 读取终端当前行列数。 */
    const dimensions = () => ({ cols: term.cols, rows: term.rows });
    /** 关闭后端伪终端。 */
    const close = (session) => invoke('terminal_close', { id: session.id });
    /** 反馈运行失败并释放会话。 */
    const fail = (error, state = 'error') =>
      setStatus({ state, error: String(error?.message || error) });

    /** 将行列变化传给终端进程。 */
    const sendSize = async (session) => {
      if (!session.ready || session.resizing || session.stopping || !isCurrent(session)) return;
      const { cols, rows } = dimensions();
      const key = `${cols}:${rows}`;
      if (session.size === key) return;
      session.size = key;
      session.resizing = true;
      try {
        await invoke('terminal_resize', { id: session.id, cols, rows });
      } catch {
        /* 调整窗口尺寸时，终端进程可能已经退出。 */
      } finally {
        session.resizing = false;
        void sendSize(session);
      }
    };
    /** 按容器重排终端网格。 */
    const fitToHost = () => {
      if (!host.clientHeight || !host.clientWidth) return;
      const next = fit.proposeDimensions();
      if (next && (next.cols !== term.cols || next.rows !== term.rows))
        term.resize(next.cols, next.rows);
      if (current) void sendSize(current);
    };

    /** 按需启动唯一终端会话。 */
    const start = () => {
      if (disposed || current) return;
      started = true;
      fitToHost();
      term.reset();
      const { cols, rows } = dimensions();
      const session = { id: crypto.randomUUID(), size: `${cols}:${rows}`, input: '' };
      current = session;
      // ConPTY 可能在启动请求返回前查询光标位置。允许 xterm 先响应，
      // 暂存输入，等原生管道就绪后再写入。
      term.options.disableStdin = false;
      setStatus({ state: 'starting' });
      const events = new Channel();
      /** 接收仍活动的终端输出。 */
      events.onmessage = (event) => {
        if (!isCurrent(session)) return;
        if (event.kind === 'data') term.write(Uint8Array.from(event.bytes));
        if (event.kind === 'exit') {
          current = null;
          term.options.disableStdin = true;
          setStatus({ state: 'exited', code: event.code });
        }
      };
      invoke('terminal_start', { id: session.id, cwd: directory, cols, rows, events }).then(
        () => {
          if (!isCurrent(session)) {
            void close(session).catch(() => {});
            return;
          }
          session.ready = true;
          setStatus({ state: 'running' });
          void sendSize(session);
          void write(session);
        },
        (error) => {
          if (!isCurrent(session)) return;
          current = null;
          term.options.disableStdin = true;
          fail(error);
        },
      );
    };

    /** 向伪终端写入键盘数据。 */
    const write = async (session) => {
      if (
        session.writing ||
        session.stopping ||
        !session.ready ||
        !isCurrent(session) ||
        !session.input
      )
        return;
      session.writing = true;
      const data = session.input;
      session.input = '';
      try {
        await invoke('terminal_write', { id: session.id, data });
      } catch (error) {
        if (isCurrent(session) && !session.stopping) fail(error, 'running');
      } finally {
        session.writing = false;
        void write(session);
      }
    };
    const inputs = term.onData((data) => {
      if (!current || current.stopping) return;
      current.input += data;
      void write(current);
    });
    term.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || isImeComposing(event)) return true;
      const action = matchesHotkey(event, 'terminalCopy', 'terminalPaste');
      const copySelection = term.hasSelection() && matchesHotkey(event, 'editCopy');
      if (action === 'terminalCopy' || copySelection) {
        event.preventDefault();
        if (term.hasSelection())
          void navigator.clipboard?.writeText(term.getSelection()).catch(() => {});
        return false;
      }
      if (action === 'terminalPaste') {
        event.preventDefault();
        const session = current;
        void readMenuClipboardText().then(
          (text) => {
            if (text && session && !session.stopping && isCurrent(session)) term.paste(text);
          },
          () => {},
        );
        return false;
      }
      return true;
    });

    /** 合并重复的布局请求。 */
    const schedule = () => {
      if (host.closest('[data-resizing]')) {
        if (!resizeTimer)
          resizeTimer = win.setTimeout(() => {
            resizeTimer = 0;
            fitToHost();
          }, 50);
        return;
      }
      if (!frame)
        frame = win.requestAnimationFrame(() => {
          frame = 0;
          fitToHost();
        });
    };
    const resize = new ResizeObserver(schedule);
    resize.observe(host);
    const panel = host.closest('.output-console');
    panel?.addEventListener('console:resize-end', schedule);
    engineRef.current = {
      /** 激活当前终端面板。 */
      activate() {
        if (!started) start();
        fitToHost();
        term.focus();
      },
      /** 刷新终端颜色设置。 */
      theme() {
        term.options.theme = terminalTheme(host);
      },
      /** 启动终端并取得焦点。 */
      start() {
        start();
        term.focus();
      },
      /** 清屏后恢复输入焦点。 */
      clear() {
        term.clear();
        term.focus();
      },
      /** 停止就绪且尚未终止的会话。 */
      stop() {
        const session = current;
        if (!session?.ready || session.stopping) return;
        session.stopping = true;
        term.options.disableStdin = true;
        setStatus({ state: 'stopping' });
        void close(session).catch((error) => {
          if (!isCurrent(session)) return;
          session.stopping = false;
          term.options.disableStdin = false;
          fail(error, 'running');
        });
      },
    };
    return () => {
      disposed = true;
      if (current?.ready) void close(current).catch(() => {});
      if (frame) win.cancelAnimationFrame(frame);
      win.clearTimeout(resizeTimer);
      panel?.removeEventListener('console:resize-end', schedule);
      resize.disconnect();
      inputs.dispose();
      host.removeEventListener('contextmenu', onContextMenu, true);
      host.ownerDocument.querySelector('.terminal-link-menu')?.remove();
      links.dispose();
      term.dispose();
      engineRef.current = null;
    };
  }, [directory, t, preview]);

  useEffect(() => {
    if (!active || preview) return;
    const frame = requestAnimationFrame(() => engineRef.current?.activate());
    return () => cancelAnimationFrame(frame);
  }, [active, preview]);
  useEffect(() => {
    if (preview) engineRef.current?.render(transcript);
  }, [preview, transcript, t]);
  useEffect(() => {
    engineRef.current?.theme();
  }, [theme]);

  const canStart = status.state === 'exited' || status.state === 'error';
  return (
    <div
      className="integrated-terminal"
      id={active ? 'terminal-panel' : undefined}
      role="tabpanel"
      aria-labelledby="terminal-tab"
      hidden={!active}
    >
      <div className="integrated-terminal__host" ref={hostRef} />
      <footer className="integrated-terminal__tools">
        <span role="status" aria-label={status.error || directory}>
          {preview ? t('onboarding.toolDemo') : status.error || t(`terminal.${status.state}`, { code: status.code ?? '—' })}
        </span>
        <button type="button" onClick={() => engineRef.current?.clear()}>
          {t('console.clear')}
        </button>
        {canStart ? (
          <button type="button" onClick={() => engineRef.current?.start()}>
            {t('terminal.new')}
          </button>
        ) : (
          <button
            type="button"
            disabled={status.state !== 'running'}
            onClick={() => engineRef.current?.stop()}
          >
            {t('terminal.stop')}
          </button>
        )}
      </footer>
    </div>
  );
}
