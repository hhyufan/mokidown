import { describe, expect, it, vi, afterEach } from 'vitest';
import { buildMonacoFontFamily, watchMonacoFonts } from './monacoFonts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('monacoFonts', () => {
  it('includes Source-HanSan fallback in the Monaco font stack', () => {
    expect(buildMonacoFontFamily('JetBrains Mono')).toBe(
      "'JetBrains Mono', 'Source-HanSan', 'Fira Code', Consolas, monospace",
    );
  });

  it('remeasures Monaco fonts when web fonts finish loading and cleans up listeners', async () => {
    const listeners = new Map();
    let resolveReady;
    const ready = new Promise((resolve) => {
      resolveReady = resolve;
    });
    const fonts = {
      status: 'loading',
      ready,
      addEventListener: vi.fn((type, handler) => listeners.set(type, handler)),
      removeEventListener: vi.fn((type, handler) => {
        if (listeners.get(type) === handler) listeners.delete(type);
      }),
    };
    vi.stubGlobal('document', { fonts });
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      cb();
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const monaco = { editor: { remeasureFonts: vi.fn() } };
    const onRemeasure = vi.fn();
    const stop = watchMonacoFonts(monaco, onRemeasure);

    resolveReady();
    await Promise.resolve();
    await Promise.resolve();
    expect(monaco.editor.remeasureFonts).toHaveBeenCalledTimes(1);
    expect(onRemeasure).toHaveBeenCalledTimes(1);

    listeners.get('loadingdone')?.();
    expect(monaco.editor.remeasureFonts).toHaveBeenCalledTimes(2);
    expect(onRemeasure).toHaveBeenCalledTimes(2);

    stop();
    expect(fonts.removeEventListener).toHaveBeenCalledWith('loadingdone', expect.any(Function));
    expect(listeners.size).toBe(0);
  });
});
