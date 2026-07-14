import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { once } from 'node:events';
import path from 'node:path';
import { prepareWorkspace } from './workspace.js';

const ALLOWED_TOOLS = [
  'mcp__gitee',
  'Bash(git:*)',
  'Bash(npm:*)',
  'Bash(pnpm:*)',
  'Bash(node:*)',
  'Bash(uv:*)',
  'Bash(python:*)',
  'Bash(python3:*)',
  'Bash(pytest:*)',
  'Read',
  'Grep',
  'Glob',
].join(',');

/**
 * 队列 worker 的任务处理器：准备 worktree → 组装提示词 → spawn 独立
 * `claude -p` 进程（每个 PR 天然获得独立上下文窗口）→ 清理。
 */
export async function reviewJob(job, { config, rootDir, logger = console }) {
  const template = await readFile(path.join(rootDir, 'prompts', 'review-prompt.md'), 'utf8');
  const prompt = renderTemplate(template, job);

  await mkdir(path.join(rootDir, 'logs'), { recursive: true });
  const logPath = path.join(rootDir, 'logs', `pr-${job.number}-${Date.now()}.log`);

  if (config.dryRun) {
    logger.info(`[review] dryRun：跳过 claude 调用，PR#${job.number}，提示词 ${prompt.length} 字符`);
    return { dryRun: true, logPath: null };
  }

  const workspace = await prepareWorkspace(job, {
    rootDir,
    giteeToken: config.giteeToken,
    logger,
  });

  try {
    return await runClaude(prompt, {
      cwd: workspace.worktreePath,
      timeoutMs: config.reviewTimeoutMs,
      extraArgs: config.claudeArgs,
      logPath,
      logger,
      job,
    });
  } finally {
    await workspace.cleanup();
  }
}

export function renderTemplate(template, vars) {
  return template.replaceAll(/\{\{(\w+)\}\}/g, (match, key) =>
    Object.hasOwn(vars, key) ? String(vars[key]) : match,
  );
}

const isWindows = process.platform === 'win32';

async function runClaude(prompt, { cwd, timeoutMs, extraArgs, logPath, logger, job }) {
  // 提示词经 stdin 传入（claude -p 不带参数即读 stdin），
  // 避免 Windows 命令行长度限制与 shell 转义问题
  const args = [
    '-p',
    '--output-format', 'json',
    '--allowedTools', ALLOWED_TOOLS,
    ...extraArgs,
  ];

  logger.info(`[review] 启动审查: PR#${job.number}，日志 ${logPath}`);
  const logStream = createWriteStream(logPath);
  // Windows 上 claude 是 npm 的 .cmd 垫片，Node 要求经 shell 启动
  const child = isWindows
    ? spawn('claude', args.map(quoteForCmd), { cwd, shell: true, stdio: ['pipe', 'pipe', 'pipe'] })
    : spawn('claude', args, { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.end(prompt);
  child.stdout.pipe(logStream, { end: false });
  child.stderr.pipe(logStream, { end: false });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    logger.warn(`[review] PR#${job.number} 审查超时（${timeoutMs}ms），终止进程`);
    killTree(child);
  }, timeoutMs);

  try {
    const [exitCode, signal] = await once(child, 'exit');
    if (timedOut) {
      throw new Error(`审查超时（${Math.round(timeoutMs / 60000)} 分钟），已终止`);
    }
    if (exitCode !== 0) {
      throw new Error(`claude 退出码 ${exitCode}${signal ? `（信号 ${signal}）` : ''}，详见 ${logPath}`);
    }
    logger.info(`[review] PR#${job.number} 审查完成`);
    return { exitCode, logPath };
  } finally {
    clearTimeout(timer);
    logStream.end();
  }
}

/** 终止 claude 进程；Windows 上 shell 包了一层，需 taskkill 杀整棵进程树 */
function killTree(child) {
  if (isWindows) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

/** shell:true 时 Node 不做参数引用，cmd 下手动加双引号 */
function quoteForCmd(arg) {
  return `"${arg.replaceAll('"', '\\"')}"`;
}
