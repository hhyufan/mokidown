import { parserCtx } from '@milkdown/kit/core';
import { Slice } from '@milkdown/kit/prose/model';
import { Plugin } from '@milkdown/kit/prose/state';
import { $prose } from '@milkdown/kit/utils';
import { completePastedInlinePair } from './milkdownLiveSyntax';
import { clipboardImageSources, readImagePasteEvent } from '@utils/clipboardImages';
import { readNativeClipboardPaths } from '@utils/menuClipboard';
import { resolveMarkdownAssetPath } from '@utils/markdownAssets';

/**
 * 把制表符分隔的表格文本（Excel / 网页表格复制出的 text/plain）转成 GFM 表格。
 * 单列、行数不足时返回 null；行尾缺列会补空单元格，首行缺表头时左上角留空。
 */
export function tsvToMarkdownTable(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .filter((line) => line.trim() !== '');
  if (lines.length < 2) return null;
  const rows = lines.map((line) => line.split('\t').map((cell) => cell.trim()));
  if (rows.some((row) => row.length < 2)) return null;
  const columns = Math.max(...rows.map((row) => row.length));
  /** 转义粘贴文本中的语法符号。 */
  const escape = (cell) => cell.replace(/\|/g, '\\|');
  // 首行少列通常是左上角表头缺失（例如从 Markdown 表格复制时丢了一列），
  // 补在开头让数据列与表头对齐；数据行少列则补在末尾。
  const padded = rows.map((row, index) => {
    const missing = columns - row.length;
    if (!missing) return row;
    const filler = Array.from({ length: missing }, () => '');
    return index === 0 ? [...filler, ...row] : [...row, ...filler];
  });
  const header = `| ${padded[0].map(escape).join(' | ')} |`;
  const separator = `| ${Array.from({ length: columns }, () => '---').join(' | ')} |`;
  const body = padded.slice(1).map((row) => `| ${row.map(escape).join(' | ')} |`);
  return [header, separator, ...body].join('\n');
}

/**
 * 聊天/网页复制整段内容时，text/plain 是混合文本：标题、代码行和表格混在一起，
 * 表格块表现为连续的制表符行。把连续表格块转成 GFM 表格，其余行原样保留，
 * 这样即使剪贴板没有 text/html 也能保留表格结构。
 */
export function mixedTextToMarkdown(text) {
  const lines = String(text || '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const out = [];
  let block = [];
  let changed = false;
  /** 提交累计的纯文本片段。 */
  const flush = () => {
    if (block.length >= 2) {
      const table = tsvToMarkdownTable(block.join('\n'));
      if (table) {
        out.push(table);
        changed = true;
        block = [];
        return;
      }
    }
    out.push(...block);
    block = [];
  };
  for (const line of lines) {
    if (line.includes('\t') && line.trim() !== '') block.push(line);
    else {
      flush();
      out.push(line);
    }
  }
  flush();
  return changed ? out.join('\n') : null;
}

/** 纯文本里是否已经带 Markdown 结构（而不是渲染后的普通文本）。 */
export function looksLikeMarkdown(text) {
  return /^(?:#{1,6}\s|```)/m.test(text) || /\|.*\|/m.test(text) || /\*\*[^*\n]+\*\*/.test(text);
}

const RICH_HTML = /<(?:h[1-6]|table|thead|tbody|ul|ol|pre|blockquote|strong|em)\b/i;
const BLOCK_MARKDOWN = /^ {0,3}(?:>|(?:[-+*]|\d{1,9}[.)])[ \t]+|~{3,}|<!--)/m;

/**
 * 只允许普通段落与选区两侧拼接。若开放标题、列表或表格的首尾，
 * ProseMirror 会把首项合入前文，或把选区后的正文接到末尾单元格里。
 */
function insertStructuredSlice(view, slice) {
  if (!slice?.size) return false;
  const { content, openStart, openEnd } = slice;
  const start = content.firstChild.type.name === 'paragraph' ? openStart : 0;
  const end = content.lastChild.type.name === 'paragraph' ? openEnd : 0;
  view.dispatch(
    view.state.tr
      .replaceSelection(new Slice(content, start, end))
      .scrollIntoView()
      .setMeta('paste', true)
      .setMeta('uiEvent', 'paste'),
  );
  return true;
}

/** 将 Markdown 解析为当前选区可插入的节点。 */
function insertMarkdown(view, ctx, markdown) {
  const doc = ctx.get(parserCtx)(String(markdown).replace(/\r\n?/g, '\n'));
  return !!doc && insertStructuredSlice(view, Slice.maxOpen(doc.content));
}

/** 读取图片文件为 data URL。 */
function readImageAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    /** 读取完成后提供图片数据。 */
    reader.onload = () => resolve(String(reader.result || ''));
    /** 转交图片读取失败。 */
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** 从 MIME 推断图片扩展名。 */
function imageExtension(type) {
  const subtype = String(type || '').split('/')[1] || 'png';
  if (subtype === 'svg+xml') return 'svg';
  if (subtype === 'jpeg') return 'jpg';
  return subtype.replace(/[^a-z0-9]/gi, '') || 'png';
}

/** 把粘贴的图片写入默认目录，或退回 Base64 内嵌。 */
async function resolvePastedImageSrc(file, index, source) {
  const [{ default: useConfigStore }, { readImageFile, writeBinaryFile }, { getImageHostRule }] =
    await Promise.all([
      import('@store/useConfigStore'),
      import('@utils/tauriApi'),
      import('@/services/settingsDocuments'),
    ]);
  const { imageDefaultDir = '' } = useConfigStore.getState();
  const dir = String(imageDefaultDir).trim();
  const isEndpoint = /^https?:\/\//i.test(dir) || /:[0-9]+(?:\/|$)/.test(dir);
  const rule = getImageHostRule();
  if (!file && (rule || (dir && !isEndpoint)) && /^(?:file:\/\/|[a-z]:\/|\/{1,2}[^/])/i.test(source)) {
    try {
      file = await readImageFile(resolveMarkdownAssetPath(source));
    } catch {
      return source;
    }
  }
  if (!file) return source;
  if (source && !rule && (!dir || isEndpoint)) return source;
  const dataUrl = await readImageAsDataUrl(file);
  const base64 = dataUrl.split(',')[1] || '';
  const name = `image-${Date.now()}-${index}.${imageExtension(file.type)}`;
  if (rule) {
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const uploaded = await invoke('upload_image', {
        rule,
        filename: name,
        mime: file.type || 'image/png',
        contentBase64: base64,
      });
      if (uploaded) return uploaded;
    } catch (error) {
      console.warn('[paste] Image host upload failed, falling back:', error);
    }
  }
  if (dir && !isEndpoint && base64) {
    const target = `${dir.replace(/[\\/]+$/, '')}/${name}`;
    try {
      await writeBinaryFile(target, base64);
      return target.replaceAll('\\', '/');
    } catch (error) {
      console.warn('[paste] Failed to write image to configured directory:', error);
    }
  }
  return source || dataUrl;
}

/**
 * 按需给 Markdown 链接目标加尖括号：含空格、括号或反斜杠时才需要。
 *
 * @param {string} src 图片地址。
 * @returns {string} 可直接放进 Markdown 图片语法的目标。
 */
export function markdownImageDestination(src) {
  const value = String(src || '');
  return /[\s()\\<>]/.test(value) ? `<${value}>` : value;
}

/**
 * 保存/上传粘贴图片，并返回图片地址与用于 alt 的文件名。
 *
 * @param {File} file 图片文件。
 * @param {number} index 同一批图片中的序号。
 * @returns {Promise<{src: string, name: string}>} 图片地址与文件名。
 */
export async function resolvePastedImage(file, index = 0, source = '') {
  const src = await resolvePastedImageSrc(file, index, source);
  const fallback = file?.name || `image-${Date.now()}-${index}.${imageExtension(file?.type)}`;
  let name = fallback;
  if (/^https?:\/\//i.test(src)) {
    const segment = src.split('/').pop()?.split('?')[0] || '';
    try {
      name = decodeURIComponent(segment) || fallback;
    } catch {
      name = segment || fallback;
    }
  } else if (src && !src.startsWith('data:')) {
    name = src.split(/[\\/]/).pop() || fallback;
  }
  return { src, name: name.replace(/([\\[\]])/g, '\\$1') };
}

/** 按剪贴板顺序插入图片。 */
async function insertPastedImages(view, ctx, files, sources) {
  const state = view.state;
  if (files.length && !sources.length) {
    sources = clipboardImageSources({ paths: await readNativeClipboardPaths() });
  }
  const markdown = [];
  for (let index = 0; index < Math.max(files.length, sources.length); index++) {
    const file = files[index];
    try {
      const { src, name } = await resolvePastedImage(file, index, sources[index]);
      if (src) markdown.push(`![${name}](${markdownImageDestination(src)})`);
    } catch (error) {
      console.warn('[paste] Failed to store pasted image:', error);
    }
  }
  if (markdown.length && !view.isDestroyed && view.state.doc === state.doc &&
      view.state.selection.eq(state.selection)) insertMarkdown(view, ctx, markdown.join('\n\n'));
}

/**
 * 按剪贴板内容选择图片、表格、Markdown 或富文本粘贴路径。
 * 源码编辑器常附带高亮 HTML，优先解析 Markdown；网页富文本则通过 HTML 保留标题、表格和代码块。
 */
export const createMarkdownPastePlugin = (ctx) =>
  new Plugin({
    props: {
      /** 按内容类型选择粘贴流程。 */
      handlePaste(view, event, slice) {
        if (!view.editable || view.state.selection.$from.parent.type.spec.code) return false;
        const data = event.clipboardData;
        // 一些编辑器会同时提供源码和渲染结果，后者可能省略注释、标记和换行。
        const markdown = data?.getData('text/markdown') || data?.getData('text/x-markdown');
        if (markdown?.trim() && insertMarkdown(view, ctx, markdown)) return true;
        const { files, sources } = readImagePasteEvent(data);
        if (files.length || sources.length) {
          event.preventDefault();
          void insertPastedImages(view, ctx, files, sources);
          return true;
        }
        const text = data?.getData('text/plain') || '';
        const html = data?.getData('text/html') || '';
        if (!text && !html) return false;
        const internal = /data-pm-slice\s*=/i.test(html);
        const rich = RICH_HTML.test(html);
        // 已复制的整块源码交给 ProseMirror 原样粘贴，避免把其中的示例误解成正文或表格。
        if (internal && slice?.openStart === 0 && slice.content.firstChild?.type.name === 'code_block')
          return false;
        // 网页列表也会提供带数字的纯文本。仅在源码或内部复制时依据这些前缀判断。
        const source = looksLikeMarkdown(text);
        const blockSource = (!html || internal || /<pre\b/i.test(html)) && BLOCK_MARKDOWN.test(text);
        // 普通文本粘贴也要完成空标记对；富文本和 Markdown 结构保留原解析路径。
        if (text && !source && !blockSource && !rich && completePastedInlinePair(view, text))
          return true;
        // 表格软件/网页表格复制出的纯文本是 TSV，优先转成 GFM 表格。
        const table = tsvToMarkdownTable(text);
        if (table && insertMarkdown(view, ctx, table)) return true;
        let mode;
        try {
          mode = JSON.parse(data.getData('vscode-editor-data') || '{}').mode;
        } catch {
          // 来源信息可选，解析失败时继续根据内容判断。
        }
        // 非 Markdown 来源（如 VS Code 的 plaintext）也可能复制出 **...** 文本，
        // 只要文本本身带 Markdown 结构就继续解析，不能直接放弃。
        if (mode && mode !== 'markdown' && !source) return false;
        if (mode === 'markdown' || source || blockSource) return insertMarkdown(view, ctx, text);
        // 直接复用已由 ProseMirror 清理并解析的网页片段，避免二次解析破坏空白和表格结构。
        if (rich && !internal) return insertStructuredSlice(view, slice);
        // 没有可用的 HTML 时，退回混合文本处理：连续制表符行转表格，其余保留。
        const mixed = mixedTextToMarkdown(text);
        if (mixed) return insertMarkdown(view, ctx, mixed);
        return false;
      },
    },
  });

export const milkdownMarkdownPaste = $prose(createMarkdownPastePlugin);
