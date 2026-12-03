import { expect, it, vi } from 'vitest';
import { resolvePastedImage } from './milkdownMarkdownPaste';

const mocks = vi.hoisted(() => ({
  upload: vi.fn(), write: vi.fn(), read: vi.fn(), rule: vi.fn(), config: vi.fn(),
}));
vi.mock('@store/useConfigStore', () => ({ default: { getState: mocks.config } }));
vi.mock('@utils/tauriApi', () => ({ writeBinaryFile: mocks.write, readImageFile: mocks.read }));
vi.mock('@/services/settingsDocuments', () => ({ getImageHostRule: mocks.rule }));
vi.mock('@tauri-apps/api/core', () => ({ invoke: mocks.upload }));

it('tries configured storage before the original source and embeds only as a last resort', async () => {
  const file = new File(['bytes'], 'original.png', { type: 'image/png' });
  const original = 'https://original.example/image.png';
  mocks.config.mockReturnValue({ imageDefaultDir: 'C:/assets' });
  mocks.rule.mockReturnValue({});
  mocks.upload.mockResolvedValueOnce('https://host.example/stored.png').mockResolvedValue('');
  mocks.write.mockResolvedValueOnce(undefined).mockRejectedValue(new Error('read-only'));
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    expect((await resolvePastedImage(file, 0, original)).src).toBe('https://host.example/stored.png');
    expect(mocks.write).not.toHaveBeenCalled();
    expect((await resolvePastedImage(file, 0, original)).src).toMatch(/^C:\/assets\/image-.*\.png$/);
    expect((await resolvePastedImage(file, 0, original)).src).toBe(original);
    expect((await resolvePastedImage(file)).src).toBe('data:image/png;base64,Ynl0ZXM=');
  } finally {
    warn.mockRestore();
  }
});
