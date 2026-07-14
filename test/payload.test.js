import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWebhook, verifyToken } from '../src/payload.js';

function prPayload(overrides = {}) {
  return {
    hook_name: 'merge_request_hooks',
    action: 'open',
    pull_request: {
      number: 42,
      title: 'feat: 新增登录接口',
      html_url: 'https://gitee.com/acme/demo/pulls/42',
      head: { ref: 'feature/login' },
      base: { ref: 'master' },
    },
    project: {
      namespace: 'acme',
      path: 'demo',
      path_with_namespace: 'acme/demo',
      git_http_url: 'https://gitee.com/acme/demo.git',
    },
    ...overrides,
  };
}

test('解析合法的 PR open 事件为 job', () => {
  const result = parseWebhook(prPayload());
  assert.equal(result.kind, 'job');
  assert.deepEqual(result.job, {
    owner: 'acme',
    repo: 'demo',
    number: 42,
    title: 'feat: 新增登录接口',
    baseBranch: 'master',
    headBranch: 'feature/login',
    cloneUrl: 'https://gitee.com/acme/demo.git',
    prUrl: 'https://gitee.com/acme/demo/pulls/42',
    action: 'open',
  });
});

test('reopen 和 update 事件也入队', () => {
  for (const action of ['reopen', 'update']) {
    const result = parseWebhook(prPayload({ action }));
    assert.equal(result.kind, 'job', `action=${action}`);
  }
});

test('close/merge/approved 等动作被忽略', () => {
  for (const action of ['close', 'merge', 'approved', 'tested']) {
    const result = parseWebhook(prPayload({ action }));
    assert.equal(result.kind, 'ignored', `action=${action}`);
  }
});

test('非 merge_request_hooks 的事件被忽略', () => {
  const result = parseWebhook(prPayload({ hook_name: 'push_hooks' }));
  assert.equal(result.kind, 'ignored');
});

test('缺少关键字段时返回 invalid', () => {
  const noPr = prPayload();
  delete noPr.pull_request;
  assert.equal(parseWebhook(noPr).kind, 'invalid');

  const noUrl = prPayload();
  delete noUrl.project.git_http_url;
  assert.equal(parseWebhook(noUrl).kind, 'invalid');

  assert.equal(parseWebhook(null).kind, 'invalid');
  assert.equal(parseWebhook('not-an-object').kind, 'invalid');
});

test('namespace 缺失时从 path_with_namespace 推导 owner/repo', () => {
  const body = prPayload();
  delete body.project.namespace;
  delete body.project.path;
  const result = parseWebhook(body);
  assert.equal(result.kind, 'job');
  assert.equal(result.job.owner, 'acme');
  assert.equal(result.job.repo, 'demo');
});

test('verifyToken 密码一致返回 true，否则 false', () => {
  assert.equal(verifyToken('s3cret', 's3cret'), true);
  assert.equal(verifyToken('wrong', 's3cret'), false);
  assert.equal(verifyToken(undefined, 's3cret'), false);
  assert.equal(verifyToken('', 's3cret'), false);
});
