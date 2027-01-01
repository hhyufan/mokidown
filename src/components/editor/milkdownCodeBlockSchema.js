import { codeBlockSchema } from '@milkdown/kit/preset/commonmark';

/** 保留代码围栏语言名后的标题、行号等信息，避免编辑正文时丢失其他渲染器的配置。 */
export function configureCodeBlockMetadata(ctx) {
  ctx.update(codeBlockSchema.key, (getSchema) => (editorCtx) => {
    const schema = getSchema(editorCtx);
    return {
      ...schema,
      attrs: {
        ...schema.attrs,
        meta: { default: '', validate: 'string' },
        frontmatter: { default: null },
      },
      /** 整块复制时在富文本中携带围栏参数，复制代码按钮仍只输出源码。 */
      toDOM(node) {
        const dom = schema.toDOM(node);
        if (!node.attrs.meta) return dom;
        const [tag, attrs, ...content] = dom;
        return [tag, { ...attrs, 'data-code-meta': node.attrs.meta }, ...content];
      },
      parseDOM: schema.parseDOM.map((rule) => ({
        ...rule,
        /** 从复制的代码块恢复参数，不允许外部 HTML 把换行写入围栏头。 */
        getAttrs(dom) {
          const attrs = rule.getAttrs(dom);
          if (attrs === false) return false;
          return { ...attrs, meta: (dom.dataset.codeMeta ?? '').replace(/[\r\n]+/g, ' ') };
        },
      })),
      parseMarkdown: {
        ...schema.parseMarkdown,
        /** 单独存储附加信息，让高亮、运行和图表预览继续按纯语言名匹配。 */
        runner(state, node, type) {
          state.openNode(type, {
            language: node.lang ?? '',
            meta: node.meta ?? '',
            frontmatter: node.data?.mokiFrontmatter ?? null,
          });
          // CodeMirror 行间只占一个位置。内部统一 LF，避免 CRLF 文件每越过一行就少写一列。
          if (node.value) state.addText(node.value.replace(/\r\n?/g, '\n'));
          state.closeNode();
        },
      },
      toMarkdown: {
        ...schema.toMarkdown,
        /** 把代码内容与原有围栏参数一同交还 Markdown 序列化器。 */
        runner(state, node) {
          const { frontmatter, language } = node.attrs;
          const parent = state.top();
          // 只有文首的原始属性块使用文档分隔符。移入正文或切换语言后改用标准围栏。
          if (frontmatter && parent.type === 'root' && !parent.children?.length &&
              language === (frontmatter.open.startsWith('-') ? 'yaml' : 'toml')) {
            state.addNode('html', undefined, `${frontmatter.open}\n${node.textContent}\n${frontmatter.close}`);
            return;
          }
          state.addNode('code', undefined, node.textContent, {
            lang: node.attrs.language,
            meta: node.attrs.meta,
          });
        },
      },
    };
  });
}
