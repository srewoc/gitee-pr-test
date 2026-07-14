import { readFile } from 'node:fs/promises';

const DEFAULTS = Object.freeze({
  port: 46657,
  reviewTimeoutMs: 30 * 60 * 1000,
  maxBodyBytes: 1024 * 1024,
  claudeArgs: [],
  dryRun: false,
});

/**
 * 加载并校验配置。缺必填项快速失败。
 * giteeToken 优先取 config.json，为空则回退到环境变量 GITEE_ACCESS_TOKEN。
 */
export async function loadConfig(configPath) {
  let raw;
  try {
    raw = await readFile(configPath, 'utf8');
  } catch (err) {
    throw new Error(`无法读取配置文件 ${configPath}: ${err.message}（可从 config.example.json 复制）`);
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`配置文件 ${configPath} 不是合法 JSON: ${err.message}`);
  }

  const config = {
    ...DEFAULTS,
    ...parsed,
    giteeToken: parsed.giteeToken || process.env.GITEE_ACCESS_TOKEN || '',
  };

  const errors = [];
  if (typeof config.webhookPassword !== 'string' || config.webhookPassword.length === 0) {
    errors.push('webhookPassword 必填且不能为空');
  }
  if (!Number.isInteger(config.port) || config.port < 1 || config.port > 65535) {
    errors.push('port 必须是 1-65535 的整数');
  }
  if (!Number.isInteger(config.reviewTimeoutMs) || config.reviewTimeoutMs <= 0) {
    errors.push('reviewTimeoutMs 必须是正整数（毫秒）');
  }
  if (!Array.isArray(config.claudeArgs) || config.claudeArgs.some((a) => typeof a !== 'string')) {
    errors.push('claudeArgs 必须是字符串数组');
  }
  if (errors.length > 0) {
    throw new Error(`配置校验失败:\n- ${errors.join('\n- ')}`);
  }

  return Object.freeze(config);
}
