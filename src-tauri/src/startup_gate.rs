#[derive(Default)]
pub(crate) struct StartupGate {
    pub(crate) scheduled: bool,
    pub(crate) finished: bool,
    pub(crate) animation_suppressed: bool,
}

impl StartupGate {
    pub(crate) fn can_show_splash(&self) -> bool {
        !self.animation_suppressed && !self.scheduled && !self.finished
    }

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
