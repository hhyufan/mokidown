// 使用调用方当前加载的 Monaco 枚举，避免在读取快捷键设置时提前加载编辑器。
import { parseKeybinding } from '@utils/keybinding';

/**
 * 把归一化键位转换为 Monaco 键位掩码。Ctrl 和 Meta 均映射为平台主修饰键 CtrlCmd。
 *
 * @param {object} monaco Monaco 命名空间（需要 `KeyCode` 与 `KeyMod`）。
 * @param {string} keybinding 归一化键位，例如 `Ctrl+Shift+Slash`。
 * @returns {number|null} Monaco 键位掩码；无法识别时返回 null。
 */
export function toMonacoKeybinding(monaco, keybinding) {
  const { modifiers, code } = parseKeybinding(keybinding);
  if (!code) return null;
  const keyCode = monaco?.KeyCode?.[code];
  if (typeof keyCode !== 'number') return null;
  let mask = 0;
  if (modifiers.includes('Ctrl')) mask |= monaco.KeyMod.CtrlCmd;
  if (modifiers.includes('Meta')) mask |= monaco.KeyMod.CtrlCmd;
  if (modifiers.includes('Alt')) mask |= monaco.KeyMod.Alt;
  if (modifiers.includes('Shift')) mask |= monaco.KeyMod.Shift;
  return mask | keyCode;
}
