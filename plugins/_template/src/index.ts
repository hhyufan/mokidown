import { plugin } from '@mokidown/sdk';
import { stats } from './services/stats.js';
import { status } from './features/status.js';
import { summary } from './views/summary.js';

export default plugin(stats, status, summary);
