import { isImageAddress } from './imageFileTypes';

/**
 * 按本地路径、URI 列表、HTML 图片、纯文本的顺序选取首组可用来源，不合并重复格式。
 * HTML 保留图片下标以便与文件配对，纯文本须每行都是图片地址，避免误吞普通段落。
 */
export function clipboardImageSources({ text = '', html = '', uriList = '', paths = [], files = [] }) {
  /** 校验剪贴板中的图片地址，区分已知图像来源和普通文本。 */
  const source = (value, knownImage = false) => {
    const address = value.trim().replace(/^"([^"]+)"$/, '$1');
    if (!address || /[\r\n<>]/.test(address) ||
        (/^[\w+.-]+:/.test(address) && !/^(?:https?:\/\/|file:\/\/|[a-z]:[\\/])/i.test(address))) return '';
    return knownImage || isImageAddress(address) ? address.replace(/\\/g, '/') : '';
  };

  const local = paths.map((path) => source(path)).filter(Boolean);
  if (local.length) return local;
  const uris = uriList.split(/\r?\n/).filter((line) => !line.startsWith('#'))
    .map((line) => source(line)).filter(Boolean);
  if (uris.length) return uris;

  if (html && /<img\b/i.test(html)) {
    // 模板内容尚未挂入文档，扫描剪贴板里的图片地址不会触发网络请求。
    const template = document.createElement('template');
    template.innerHTML = html;
    const fragment = template.content;
    const images = [...fragment.querySelectorAll('img')];
    if (files.length || !fragment.textContent.trim()) {
      const addresses = images.map((img) => {
        const address = img.getAttribute('src') || '';
        return /^(?:https?:\/\/|file:\/\/|[a-z]:[\\/])/i.test(address) ? source(address, true) : '';
      });
      if (addresses.some(Boolean)) return addresses;
    }
  }

  const lines = text.trim().split(/\r?\n/);
  const addresses = lines.map((line) => {
    if (!/^(?:"?(?:https?:\/\/|file:\/\/|[a-z]:[\\/]|\.{0,2}[\\/]|[^\s/]+[\\/]))/i.test(line.trim())) return '';
    return source(line);
  });
  return addresses.every(Boolean) ? addresses : [];
}

/** 从粘贴事件的剪贴板数据中分别提取图片文件和来源地址，供编辑器按下标配对。 */
export function readImagePasteEvent(data) {
  const files = Array.from(data?.files || []).filter((file) => file.type.startsWith('image/'));
  const sources = clipboardImageSources({
    files,
    text: data?.getData('text/plain'),
    html: data?.getData('text/html'),
    uriList: data?.getData('text/uri-list'),
  });
  return { files, sources };
}
