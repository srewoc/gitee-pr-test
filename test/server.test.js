import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from '../src/server.js';

const CONFIG = { webhookPassword: 's3cret', maxBodyBytes: 1024 * 1024 };

function prBody(overrides = {}) {
  return JSON.stringify({
    hook_name: 'merge_request_hooks',
    action: 'open',
    pull_request: {
      number: 1,
      title: 't',
      html_url: 'https://gitee.com/a/b/pulls/1',
      head: { ref: 'dev' },
      base: { ref: 'master' },
    },
    project: {
      namespace: 'a',
      path: 'b',
      path_with_namespace: 'a/b',
      git_http_url: 'https://gitee.com/a/b.git',
    },
    ...overrides,
  });
}

function startServer(queue) {
  const server = createServer({ config: CONFIG, queue });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, base: `http://127.0.0.1:${port}` });
    });
  });
}

function stubQueue() {
  const pushed = [];
  return {
    pushed,
    push: (job) => pushed.push(job),
    status: () => ({ pending: 0, current: null, recent: [] }),
  };
}

test('正确密码 + PR 事件 → 200 且入队', async () => {
  const queue = stubQueue();
  const { server, base } = await startServer(queue);
  try {
    const res = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gitee-token': 's3cret' },
      body: prBody(),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.queued, true);
    assert.equal(queue.pushed.length, 1);
    assert.equal(queue.pushed[0].number, 1);
  } finally {
    server.close();
  }
});

test('错误密码 → 401 且不入队', async () => {
  const queue = stubQueue();
  const { server, base } = await startServer(queue);
  try {
    const res = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gitee-token': 'wrong' },
      body: prBody(),
    });
    assert.equal(res.status, 401);
    assert.equal(queue.pushed.length, 0);
  } finally {
    server.close();
  }
});

test('close 动作 → 200 但忽略', async () => {
  const queue = stubQueue();
  const { server, base } = await startServer(queue);
  try {
    const res = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gitee-token': 's3cret' },
      body: prBody({ action: 'close' }),
    });
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.queued, false);
    assert.equal(queue.pushed.length, 0);
  } finally {
    server.close();
  }
});

test('非法 JSON → 400', async () => {
  const queue = stubQueue();
  const { server, base } = await startServer(queue);
  try {
    const res = await fetch(`${base}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-gitee-token': 's3cret' },
      body: '{not json',
    });
    assert.equal(res.status, 400);
  } finally {
    server.close();
  }
});

test('GET /health 与 /status 可用，未知路径 404', async () => {
  const queue = stubQueue();
  const { server, base } = await startServer(queue);
  try {
    const health = await fetch(`${base}/health`);
    assert.equal(health.status, 200);

    const status = await fetch(`${base}/status`);
    assert.equal(status.status, 200);
    const data = await status.json();
    assert.equal(data.pending, 0);

    const missing = await fetch(`${base}/nope`);
    assert.equal(missing.status, 404);
  } finally {
    server.close();
  }
});
