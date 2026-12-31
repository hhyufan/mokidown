import { Module, nestPlugin } from '@mokidown/sdk';
import { StatsModule } from './services/stats.service.js';
import { SummaryController } from './controllers/summary.js';

@Module({
  imports: [StatsModule],
  controllers: [SummaryController],
})
class AppModule {}

export default nestPlugin(AppModule);
