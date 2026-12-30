import { useEffect } from 'react';

/**
 * 演示达到完成条件后调用可选回调。完成状态下更换回调会再次触发通知，
 * 父级应保持回调引用稳定，避免重复安排翻页。
 */
export default function useDemoComplete(complete, onComplete) {
  useEffect(() => {
    if (complete) onComplete?.();
  }, [complete, onComplete]);
}
