import i18n from '@/i18n';
import { problemPathKey } from '@store/useProblemsStore';
import { bareAny, hasHover } from './lspHover';
import { declarationAt } from './lspDeclaration';
import { lspLocale } from './lspLocalization';

/** 不把源码中的链接、HTML 或反引号作为悬停 Markdown 执行。 */
function plain(text) {
  return text.replace(/[\\\x60*_{}[\]()<>!#|~]/g, '\\$&');
}

/** 标注签名语言，同时隔离服务或源码返回的围栏。 */
function signature(label, language) {
  return { language: language.replace(/[^\w+-]/g, ''), value: label.replace(/\x60{3}/g, 'ˋˋˋ') };
}

/** 区分只有签名的围栏和附有正文的说明，不重复请求已经完整的服务结果。 */
function hasDocs(result) {
  return [result?.contents].flat().some((part) => {
    if (part?.language) return false;
    const text = typeof part === 'string' ? part : part?.value;
    if (!text) return false;
    const body = text.replace(/\x60{3}[\s\S]*?\x60{3}/g, '').trim();
    return !!body && !(body === text.trim() && !body.includes('\n') && /[():]/.test(body));
  });
}

/** 仅在标识符上补查；括号内第一个位置交给 signatureHelp，不移动用户的插入点。 */
export function hoverSymbol(model, position, word) {
  if (!word || !/^[\p{L}_$][\p{L}\p{M}\p{N}_$]*$/u.test(word.word)) return null;
  const line = position.lineNumber - 1;
  const start = word.startColumn - 1;
  const end = word.endColumn - 1;
  const text = model.getLineContent(position.lineNumber);
  const tokens = model.tokenization?.getLineTokens?.(position.lineNumber);
  // Monaco 的普通源码类型为 0，注释、字符串和正则字面量都不能推测成员方法。
  if (tokens?.getStandardTokenType(tokens.findTokenIndexAtOffset(start))) return null;
  const prefix = text.slice(Math.max(0, start - 120), start);
  const call = text.slice(end, end + 180).match(/^\s*(?:\?\.)?\s*(?:<[^;()]*>\s*)?\(/);
  return {
    name: word.word,
    position: { line, character: start },
    member: /\.\s*$/.test(prefix),
    receiver: prefix.match(/([\w$]+)(?:\?)?\.\s*$/)?.[1],
    call: call && { line, character: end + call[0].length },
  };
}

/** 展示标准库的实际声明。同名方法并列为参考，不能把 any 推断成某一种对象。 */
export async function javascriptReference(symbol) {
  if (!symbol?.member || !symbol.call) return null;
  const { default: methods } = await import('virtual:mokidown-javascript-methods');
  const entries = Object.hasOwn(methods, symbol.name) && methods[symbol.name];
  if (!entries) return null;
  const statics = entries.filter((entry) => entry.isStatic && entry.receiver === symbol.receiver);
  const matches = statics.length ? statics : entries.filter((entry) => !entry.isStatic);
  if (!matches.length) return null;
  const contents = [i18n.t('editor.javascriptMethodReference')];
  const locale = lspLocale() === 'zh-CN' ? await import('@/i18n/javascriptMethods') : null;
  for (const item of matches.slice(0, 3)) {
    contents.push(signature(item.signature, 'typescript'));
    const docs = locale?.methodSummary(item.receiver, symbol.name) || item.docs;
    if (docs) contents.push(plain(docs));
  }
  return { contents };
}

/** 只采纳明确的唯一定义，不扫描同名文件，不向外部 URI 发送二次悬停。 */
function uniqueDefinition(value, document) {
  const links = [value].flat().filter(Boolean);
  if (links.length !== 1) return null;
  const [link] = links;
  const uri = link.targetUri || link.uri;
  const position = (link.targetSelectionRange || link.range || link.targetRange)?.start;
  if (
    !/^file:\/\/\/[^/]/i.test(uri) ||
    /[?#\\]/.test(uri) ||
    !Number.isSafeInteger(position?.line) ||
    position.line < 0 ||
    !Number.isSafeInteger(position.character) ||
    position.character < 0
  )
    return null;
  const key = problemPathKey(uri);
  const root = problemPathKey(document.rootUri).replace(/\/$/, '');
  if (key !== problemPathKey(document.uri) && (!root || !key.startsWith(root + '/'))) return null;
  return { uri, position, key };
}

/** 原位保留服务给出的类型，只补缺失的说明。目标文档的坐标不能套回引用文件。 */
function enrich(original, label, docs, language) {
  const contents = original ? [original.contents].flat() : [signature(label, language)];
  if (docs) contents.push(typeof docs === 'string' ? plain(docs) : docs);
  return { contents, range: original?.range };
}

/** 对没有语义或只有签名的引用按能力补查，所有额外请求共享原悬停的取消条件。 */
export async function resolveSymbolHover({
  result,
  symbol,
  language,
  document,
  query,
  excerpt,
  stale,
}) {
  const script = language === 'javascript' || language === 'typescript';
  const original = hasHover(result) && !(script && bareAny(result)) ? result : null;
  if (!symbol || (original && hasDocs(original)) || stale()) return result;

  const source = { textDocument: { uri: document.uri } };
  const definitions = await query('definition', { ...source, position: symbol.position });
  if (stale()) return null;
  const target = uniqueDefinition(definitions, document);
  let best = original;
  if (target) {
    const sameFile = target.key === problemPathKey(document.uri);
    if (
      !sameFile ||
      target.position.line !== symbol.position.line ||
      target.position.character !== symbol.position.character
    ) {
      const hover = await query('hover', {
        textDocument: { uri: target.uri },
        position: target.position,
      });
      if (stale()) return null;
      if (hasHover(hover) && !bareAny(hover)) {
        const found = { contents: hover.contents, range: original?.range };
        if (hasDocs(hover)) return found;
        best ??= found;
      }
    }
    const lines = await excerpt(target);
    if (stale()) return null;
    const decl = declarationAt(lines, target.position, language);
    if (decl?.docs) return enrich(best, decl.label, decl.docs, language);
    if (decl && !best) best = enrich(null, decl.label, '', language);
  }

  if (!best && script && ![definitions].flat().some(Boolean)) {
    const reference = await javascriptReference(symbol);
    if (stale()) return null;
    if (reference) return reference;
  }
  if (symbol.call) {
    const help = await query('signatureHelp', { ...source, position: symbol.call });
    if (stale()) return null;
    const active = help?.signatures?.[help.activeSignature ?? 0];
    if (active?.label) {
      const docs = active.documentation;
      return enrich(
        best,
        active.label,
        docs?.kind === 'markdown' ? docs : (docs?.value ?? docs),
        language,
      );
    }
  }
  return best ?? result;
}
