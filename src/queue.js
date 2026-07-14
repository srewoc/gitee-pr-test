const RECENT_LIMIT = 20;

/**
 * 内存 FIFO + 单 worker 串行消费。
 * handler(job) 逐个执行；单个任务失败只记审计日志，不中断循环。
 * audit({ event, job, ... }) 由调用方注入（生产环境写 JSONL，测试注入桩）。
 */
export function createQueue({ handler, audit }) {
  const items = [];
  const recent = [];
  let current = null;
  let draining = false;
  let idleResolvers = [];

  function record(entry) {
    recent.push(entry);
    if (recent.length > RECENT_LIMIT) recent.shift();
  }

  function safeAudit(event, job, extra = {}) {
    try {
      audit({ ts: new Date().toISOString(), event, job, ...extra });
    } catch {
      // 审计失败不能影响主流程
    }
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (items.length > 0) {
        current = items.shift();
        safeAudit('started', current);
        try {
          const result = await handler(current);
          record({ job: current, outcome: 'ok', result: result ?? null });
          safeAudit('finished', current, { result: result ?? null });
        } catch (err) {
          record({ job: current, outcome: 'error', error: err?.message ?? String(err) });
          safeAudit('failed', current, { error: err?.message ?? String(err) });
        }
        current = null;
      }
    } finally {
      draining = false;
      current = null;
      const resolvers = idleResolvers;
      idleResolvers = [];
      for (const resolve of resolvers) resolve();
    }
  }

  return {
    push(job) {
      items.push(job);
      safeAudit('enqueued', job);
      drain();
    },
    status() {
      return {
        pending: items.length,
        current,
        recent: [...recent],
      };
    },
    /** 等待队列清空（供测试与优雅退出使用） */
    idle() {
      if (!draining && items.length === 0) return Promise.resolve();
      return new Promise((resolve) => idleResolvers.push(resolve));
    },
  };
}
