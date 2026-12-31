import { view } from '@mokidown/sdk';
import type { StatsService } from '../services/stats.service.js';

/** 只显示本次预览快照的结果，按钮带回界面所示的数值。 */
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

/** 为控制器注入的统计实例创建视图，命令与预览使用同一统计规则。 */
export function createSummaryView(stats: StatsService) {
  return view({
    id: 'stats.summary',
    title: '文档摘要',
    extensions: ['mnote'],
    defaultMode: 'split',
    newFileMode: 'edit',
    /** 优先使用本轮预览快照，避免忽略未保存的输入。 */
    async render({ api }, { documentId, content }) {
      const source = content ?? (await api.editor.getDocument(documentId))?.content;
      return source == null ? null : <Summary count={stats.count(source)} />;
    },
    actions: {
      /** 复制按钮显示时对应的数值。 */
      async copy(_scope, { value }) {
        if (typeof value === 'number') await stats.copy(value);
      },
    },
  });
}
