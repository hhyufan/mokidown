import { Inject, Injectable, Module, PLUGIN_API, type PluginApi } from '@mokidown/sdk';

@Injectable()
export class StatsService {
  /** 使用本次激活的宿主客户端写入剪贴板。 */
  constructor(@Inject(PLUGIN_API) private readonly api: PluginApi) {}

  /** 忽略空白，以 Unicode 码点统计文档长度。 */
  count(source: string) {
    return Array.from(source.replace(/\s/g, '')).length;
  }

  /** 将预览或命令提供的统计结果写入剪贴板。 */
  copy(value: number) {
    return this.api.clipboard.writeText(String(value));
  }
}

@Module({ providers: [StatsService], exports: [StatsService] })
export class StatsModule {}
