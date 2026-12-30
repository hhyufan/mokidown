/** 校验插件徽章的非空文字和六位十六进制颜色，裁剪展示文字、短标记及上标，无效时返回 null。 */
export function normalizePluginBadge(badge) {
  if (typeof badge?.text !== 'string' || !badge.text.trim() || !/^#[\da-f]{6}$/i.test(badge.color)) return null;
  const mark = typeof badge.mark === 'string' ? badge.mark.trim().slice(0, 3) : '';
  const superscript = typeof badge.superscript === 'string' ? Array.from(badge.superscript.trim()).slice(0, 2).join('') : '';
  return { text: badge.text.trim().slice(0, 32), color: badge.color, ...(mark && { mark }), ...(superscript && { superscript }) };
}
