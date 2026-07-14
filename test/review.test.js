import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderTemplate } from '../src/review.js';

test('renderTemplate 替换全部已知占位符', () => {
  const out = renderTemplate('PR #{{number}} 从 {{headBranch}} 到 {{baseBranch}}，仓库 {{owner}}/{{repo}}', {
    number: 42,
    headBranch: 'dev',
    baseBranch: 'master',
    owner: 'acme',
    repo: 'demo',
  });
  assert.equal(out, 'PR #42 从 dev 到 master，仓库 acme/demo');
});

test('renderTemplate 保留未知占位符原样', () => {
  const out = renderTemplate('{{number}} 和 {{unknown}}', { number: 1 });
  assert.equal(out, '1 和 {{unknown}}');
});

test('renderTemplate 同一占位符出现多次全部替换', () => {
  const out = renderTemplate('{{repo}}-{{repo}}', { repo: 'x' });
  assert.equal(out, 'x-x');
});
