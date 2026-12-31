/** 绘制文档摘要和复制操作。 */
export function Summary({ count }: { count: number }) {
  return (
    <space>
      <text>正文共 {count} 个字符</text>
      <button id="copy" value={count} variant="primary">
        复制字符数
      </button>
    </space>
  );
}
