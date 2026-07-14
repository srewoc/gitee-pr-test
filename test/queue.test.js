import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createQueue } from '../src/queue.js';

const noopAudit = () => {};

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

test('任务严格串行执行', async () => {
  let concurrent = 0;
  let maxConcurrent = 0;
  const order = [];
  const queue = createQueue({
    audit: noopAudit,
    handler: async (job) => {
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((r) => setTimeout(r, 10));
      order.push(job.number);
      concurrent -= 1;
    },
  });

  queue.push({ number: 1 });
  queue.push({ number: 2 });
  queue.push({ number: 3 });
  await queue.idle();

  assert.equal(maxConcurrent, 1);
  assert.deepEqual(order, [1, 2, 3]);
});

test('单个任务抛错不影响后续任务', async () => {
  const done = [];
  const queue = createQueue({
    audit: noopAudit,
    handler: async (job) => {
      if (job.number === 2) throw new Error('boom');
      done.push(job.number);
    },
  });

  queue.push({ number: 1 });
  queue.push({ number: 2 });
  queue.push({ number: 3 });
  await queue.idle();

  assert.deepEqual(done, [1, 3]);
  const status = queue.status();
  assert.equal(status.pending, 0);
  assert.equal(status.current, null);
  const failed = status.recent.find((r) => r.job.number === 2);
  assert.equal(failed.outcome, 'error');
});

test('status 反映排队与执行状态', async () => {
  const gate = deferred();
  const queue = createQueue({
    audit: noopAudit,
    handler: () => gate.promise,
  });

  queue.push({ number: 1 });
  queue.push({ number: 2 });
  await new Promise((r) => setImmediate(r));

  const running = queue.status();
  assert.equal(running.current.number, 1);
  assert.equal(running.pending, 1);

  gate.resolve();
  await queue.idle();
  assert.equal(queue.status().pending, 0);
});

test('每个阶段都写审计日志', async () => {
  const events = [];
  const queue = createQueue({
    audit: (event) => events.push(event),
    handler: async () => {},
  });

  queue.push({ number: 7 });
  await queue.idle();

  const types = events.map((e) => e.event);
  assert.deepEqual(types, ['enqueued', 'started', 'finished']);
  assert.ok(events.every((e) => e.job.number === 7));
});
