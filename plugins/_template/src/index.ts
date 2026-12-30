import { plugin } from '@mokidown/sdk';
import { stats } from './stats.js';
import { status } from './status.js';
import { summary } from './summary.js';

export default plugin(stats, status, summary);
