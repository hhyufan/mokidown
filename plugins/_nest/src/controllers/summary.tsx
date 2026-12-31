import {
  Command,
  Controller,
  Inject,
  On,
  PLUGIN_API,
  view,
  type OnModuleInit,
  type PluginApi,
} from '@mokidown/sdk';
import { StatsService } from '../services/stats.service.js';

@Controller()
export class SummaryController implements OnModuleInit {
  /** 状态栏、命令和视图共用同一个统计服务。 */
  constructor(
    @Inject(PLUGIN_API) private readonly api: PluginApi,
    @Inject(StatsService) private readonly stats: StatsService,
  ) {}

  /** 插件激活时同步已经打开的文档。 */
  async onModuleInit() {
    await this.update();
  }

  /** 切换文档或修改内容时刷新状态栏。 */
  @On('documentsChanged')
  @On('documentContentChanged')
  async update() {
    const doc = await this.api.editor.getActiveDocument();
    if (!doc?.name.endsWith('.mnote')) {
      await this.api.statusBar.remove('stats.count');
      return;
    }
    await this.api.statusBar.set('stats.count', {
      documentId: doc.id,
      text: this.stats.count(doc.content) + ' 字符',
      command: 'stats.copy',
    });
  }

  /** 处理来自状态栏或命令面板的复制操作。 */
  @Command('stats.copy', '复制字符数')
  async copy() {
    const doc = await this.api.editor.getActiveDocument();
    if (doc?.name.endsWith('.mnote')) await this.stats.copy(this.stats.count(doc.content));
  }

  /** 挂载 TSX 预览，回调捕获本次激活的统计服务。 */
  features() {
    const { stats } = this;
    return [
      view({
        id: 'stats.summary',
        title: '文档摘要',
        extensions: ['mnote'],
        defaultMode: 'split',
        newFileMode: 'edit',
        /** 优先使用本轮预览快照，避免忽略未保存的输入。 */
        async render({ api }, { documentId, content }) {
          const source = content ?? (await api.editor.getDocument(documentId))?.content;
          if (source == null) return null;
          const count = stats.count(source);
          return (
            <space>
              <text>正文共 {count} 个字符</text>
              <button id="copy" value={count} variant="primary">
                复制字符数
              </button>
            </space>
          );
        },
        actions: {
          /** 复制按钮显示时对应的数值。 */
          async copy(_scope, { value }) {
            if (typeof value === 'number') await stats.copy(value);
          },
        },
      }),
    ];
  }
}
