/// 记录主窗口接管进度和是否禁用启动动画，防止重复调度或在接管后再次显示启动画面。
#[derive(Default)]
pub(crate) struct StartupGate {
    pub(crate) scheduled: bool,
    pub(crate) finished: bool,
    pub(crate) animation_suppressed: bool,
}

impl StartupGate {
    /// 动画未禁用，且主窗口尚未安排或完成接管时，才可显示启动画面。
    pub(crate) fn can_show_splash(&self) -> bool {
        !self.animation_suppressed && !self.scheduled && !self.finished
    }

    /// 标记主窗口即将接管，已安排或已完成时返回假。调度失败后调用方可重置标记重试。
    pub(crate) fn schedule(&mut self) -> bool {
        if self.scheduled || self.finished {
            return false;
        }
        self.scheduled = true;
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 验证交接只调度一次且失败可重试。
    #[test]
    fn schedules_a_single_handover_and_allows_retry_after_failure() {
        let mut state = StartupGate::default();
        assert!(state.schedule());
        assert!(!state.schedule());
        state.scheduled = false;
        assert!(state.schedule());
        state.finished = true;
        state.scheduled = false;
        assert!(!state.schedule());
    }

    /// 验证文件启动时跳过启动页仍需交接。
    #[test]
    fn file_launch_skips_splash_without_bypassing_the_workspace_handover() {
        let mut gate = StartupGate::default();
        assert!(gate.can_show_splash());
        gate.animation_suppressed = true;
        assert!(!gate.can_show_splash());
        assert!(!gate.scheduled);
        assert!(!gate.finished);
        assert!(gate.schedule());
        assert!(!gate.can_show_splash());
    }
}
