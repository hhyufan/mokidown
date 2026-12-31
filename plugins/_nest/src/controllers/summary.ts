import {
  Command,
  Controller,
  Inject,
  On,
  PLUGIN_API,
  type OnModuleInit,
  type PluginApi,
} from '@mokidown/sdk';
import { StatsService } from '../services/stats.service.js';
import { createSummaryView } from '../views/summary.js';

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

  /** 把当前激活的统计服务交给视图，避免组件读取全局状态。 */
  features() {
    return [createSummaryView(this.stats)];
  }
}
