import { timingSafeEqual } from 'node:crypto';

const PR_HOOK_NAME = 'merge_request_hooks';
const REVIEW_ACTIONS = new Set(['open', 'reopen', 'update']);

/** 密码模式校验：X-Gitee-Token 与配置密码恒定时间比对 */
export function verifyToken(token, password) {
  if (typeof token !== 'string' || typeof password !== 'string' || token.length === 0) {
    return false;
  }
  const a = Buffer.from(token, 'utf8');
  const b = Buffer.from(password, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * 解析 Gitee webhook payload。
 * 返回三种结果之一：
 *  { kind: 'job', job }        — 应入队审查
 *  { kind: 'ignored', reason } — 合法请求但无需审查
 *  { kind: 'invalid', error }  — payload 不完整或格式错误
 */
export function parseWebhook(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return { kind: 'invalid', error: 'payload 不是 JSON 对象' };
  }
  if (body.hook_name !== PR_HOOK_NAME) {
    return { kind: 'ignored', reason: `hook_name=${body.hook_name}，仅处理 ${PR_HOOK_NAME}` };
  }
  if (!REVIEW_ACTIONS.has(body.action)) {
    return { kind: 'ignored', reason: `action=${body.action}，仅处理 open/reopen/update` };
  }

  const pr = body.pull_request;
  const project = body.project;
  if (!pr || typeof pr !== 'object' || !project || typeof project !== 'object') {
    return { kind: 'invalid', error: '缺少 pull_request 或 project 字段' };
  }

  const { owner, repo } = resolveOwnerRepo(project);
  const number = pr.number;
  const cloneUrl = project.git_http_url;
  const baseBranch = pr.base?.ref;
  const headBranch = pr.head?.ref;

  if (!owner || !repo || !Number.isInteger(number) || !cloneUrl || !baseBranch || !headBranch) {
    return { kind: 'invalid', error: '缺少 owner/repo/number/cloneUrl/分支等关键字段' };
  }

  return {
    kind: 'job',
    job: Object.freeze({
      owner,
      repo,
      number,
      title: typeof pr.title === 'string' ? pr.title : '',
      baseBranch,
      headBranch,
      cloneUrl,
      prUrl: typeof pr.html_url === 'string' ? pr.html_url : '',
      action: body.action,
    }),
  };
}

function resolveOwnerRepo(project) {
  if (typeof project.namespace === 'string' && typeof project.path === 'string'
    && project.namespace && project.path) {
    return { owner: project.namespace, repo: project.path };
  }
  if (typeof project.path_with_namespace === 'string') {
    const parts = project.path_with_namespace.split('/');
    if (parts.length === 2 && parts[0] && parts[1]) {
      return { owner: parts[0], repo: parts[1] };
    }
  }
  return { owner: null, repo: null };
}
