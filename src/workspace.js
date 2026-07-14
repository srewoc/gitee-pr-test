import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const GIT_TIMEOUT_MS = 5 * 60 * 1000;

/**
 * 为一次审查准备独立工作区：
 * 1. 维护每仓库一份本地克隆缓存（repos/{owner}__{repo}）
 * 2. fetch PR 头引用（Gitee 支持 refs/pull/{n}/head）
 * 3. 建独立 worktree（worktrees/pr-{n}-{时间戳}），detach 在 PR 头
 * 返回 { repoDir, worktreePath, cleanup }。
 */
export async function prepareWorkspace(job, { rootDir, giteeToken, logger = console }) {
  const repoDir = path.join(rootDir, 'repos', `${job.owner}__${job.repo}`);
  const authUrl = withToken(job.cloneUrl, giteeToken);

  await mkdir(path.join(rootDir, 'repos'), { recursive: true });
  await mkdir(path.join(rootDir, 'worktrees'), { recursive: true });

  if (!existsSync(path.join(repoDir, '.git'))) {
    logger.info(`[workspace] 克隆 ${job.owner}/${job.repo}`);
    await git(['clone', authUrl, repoDir], { token: giteeToken });
  } else {
    // 每次重设 remote，避免 token 轮换后残留旧凭据
    await git(['remote', 'set-url', 'origin', authUrl], { cwd: repoDir, token: giteeToken });
    await git(['fetch', 'origin', '--prune'], { cwd: repoDir, token: giteeToken });
  }

  const prRef = `origin/pr-${job.number}`;
  await git(
    ['fetch', 'origin', `+refs/pull/${job.number}/head:refs/remotes/origin/pr-${job.number}`],
    { cwd: repoDir, token: giteeToken },
  );

  const worktreePath = path.join(rootDir, 'worktrees', `pr-${job.number}-${Date.now()}`);
  await git(['worktree', 'add', '--detach', worktreePath, prRef], { cwd: repoDir, token: giteeToken });
  logger.info(`[workspace] worktree 就绪: ${worktreePath}`);

  return {
    repoDir,
    worktreePath,
    cleanup: async () => {
      try {
        await git(['worktree', 'remove', '--force', worktreePath], { cwd: repoDir, token: giteeToken });
      } catch (err) {
        logger.warn(`[workspace] worktree 清理失败（不影响后续任务）: ${err.message}`);
      }
    },
  };
}

async function git(args, { cwd, token } = {}) {
  try {
    return await execFileAsync('git', args, {
      cwd,
      timeout: GIT_TIMEOUT_MS,
      maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0' },
    });
  } catch (err) {
    throw new Error(`git ${args[0]} 失败: ${redact(err.message, token)}`);
  }
}

function withToken(url, token) {
  if (!token) return url;
  try {
    const u = new URL(url);
    u.username = 'oauth2';
    u.password = token;
    return u.toString();
  } catch {
    return url;
  }
}

/** 错误信息中的 token 一律脱敏，避免泄漏进日志 */
function redact(message, token) {
  if (!token) return message;
  return message.split(token).join('***');
}
