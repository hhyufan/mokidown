/**
 * 判断 Markdown 的结构分析是否应转交后台线程。
 *
 * 长文按字符数分流，密集的短标题和列表则按换行数提前分流。
 * 使用逐个查找且提前停止的方式，避免为整篇文档分配行数组。
 *
 * @param {string} content 当前版本的完整 Markdown 源码。
 * @returns {boolean} 是否需要后台解析。
 */
export function shouldAnalyzeInWorker(content) {
  if (content.length > 200_000) return true;
  if (content.length < 32_000) return false;
  let offset = -1;
  for (let line = 0; line < 1_000; line += 1) {
    offset = content.indexOf('\n', offset + 1);
    if (offset < 0) return false;
  }
  return true;
}
