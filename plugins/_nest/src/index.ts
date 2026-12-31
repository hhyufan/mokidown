import { Module, nestPlugin } from '@mokidown/sdk';
import { StatsModule } from './stats.service.js';
import { SummaryController } from './summary.js';

@Module({
  imports: [StatsModule],
  controllers: [SummaryController],
})
class AppModule {}

export default nestPlugin(AppModule);
