let transition;

/** 注册当前编辑区的过渡处理函数。调用返回的清理函数不会注销后来注册的其他处理函数。 */
export function registerEditorPaneTransition(run) {
  transition = run;
  return () => {
    if (transition === run) transition = undefined;
  };
}

/** 通过已注册的过渡效果更新编辑区，尚未注册时直接执行更新并返回其结果。 */
export function transitionEditorPane(update) {
  return transition ? transition(update) : update();
}
