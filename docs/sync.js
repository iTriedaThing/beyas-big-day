const fallbackMs = 20_000;
const healthyMs = 120_000;
const batchMs = 150;

// Each open wedding owns its timers and queue. Heartbeats can change health,
// but only a snapshot advances the reconciliation deadline.
export function createPlannerSync(load, isHidden) {
  let healthy = false, failed = false, stopped = false;
  let lastStart, poll, batch, active, followUp = false;

  function schedule() {
    clearTimeout(poll);
    if (stopped || active || isHidden() || lastStart === undefined) return;
    const interval = healthy && !failed ? healthyMs : fallbackMs;
    const elapsed = Math.max(0, Date.now() - lastStart);
    poll = setTimeout(() => { if (!isHidden()) void refresh(); }, Math.max(0, interval - elapsed));
  }

  function settleBatch(result) {
    if (!batch) return;
    clearTimeout(batch.timer);
    batch.resolve(result);
    batch = undefined;
  }

  async function run() {
    try {
      do {
        followUp = false;
        lastStart = Date.now();
        failed = !(await load());
        if (followUp) settleBatch(active);
      } while (followUp && !stopped);
    } finally {
      active = undefined;
      schedule();
    }
  }

  function refresh() {
    if (stopped) return;
    clearTimeout(poll);
    // A write can commit after the current read started. Keep one trailing
    // read for those changes, even when the in-flight request succeeds.
    if (active) followUp = true;
    else active = run();
    settleBatch(active);
    return active;
  }

  function changed() {
    if (stopped || isHidden()) return;
    // Share a fixed window across saves, their echoes and notification bursts.
    // Later events cannot slide the deadline indefinitely.
    if (!batch) {
      batch = {};
      batch.promise = new Promise(resolve => { batch.resolve = resolve; });
      batch.timer = setTimeout(() => isHidden() ? settleBatch() : refresh(), batchMs);
    }
    return batch.promise;
  }

  function pause() {
    clearTimeout(poll);
    settleBatch();
  }

  return {
    refresh, changed, pause,
    afterSave: () => healthy && !isHidden() ? changed() : refresh(),
    setHealthy(value) {
      healthy = value;
      schedule();
    },
    stop() {
      stopped = true;
      pause();
    }
  };
}
