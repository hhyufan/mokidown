import { createMarkdownHistoryComparison } from '../components/history/markdownHistoryComparison';

let compare = null;

/** 复用历史对比上下文处理完整文档或后续差异查询。 */
self.onmessage = ({ data }) => {
  if ('original' in data) {
    compare = createMarkdownHistoryComparison(data.original);
    return;
  }
  if (!compare) return;
  self.postMessage(compare(data.modified));
};
