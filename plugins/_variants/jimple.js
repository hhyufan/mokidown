import Jimple from 'jimple';
import { service } from '@mokidown/sdk';
import { createStats } from '../services/stats.js';

/** 每次启用单独装配依赖，让预览与命令共享统计实例和当前会话的剪贴板。 */
export const stats = service('stats', ({ api }) => {
  const container = new Jimple();
  container.set('clipboard', api.clipboard);
  container.set('stats', (services) => createStats(services.get('clipboard')));
  return container.get('stats');
});
