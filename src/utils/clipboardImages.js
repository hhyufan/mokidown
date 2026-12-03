import { isImageAddress } from './imageFileTypes';

export function clipboardImageSources({ text = '', html = '', uriList = '', paths = [], files = [] }) {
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
    // Template contents are inert, so scanning clipboard markup won't load its images.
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
