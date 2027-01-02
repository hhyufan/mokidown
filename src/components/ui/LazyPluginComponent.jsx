import { Suspense } from 'react';
import { lazyWithRetry } from '@utils/lazyWithRetry';

const PluginComponent = lazyWithRetry(() => import('./PluginComponent'));

/** 仅当插槽或文件行真正显示插件控件时，才加载完整的控件和图标注册表。 */
export default function LazyPluginComponent(props) {
  return (
    <Suspense fallback={null}>
      <PluginComponent {...props} />
    </Suspense>
  );
}
