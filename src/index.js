import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.js';
import { createQueue } from './queue.js';
import { createServer } from './server.js';
import { reviewJob } from './review.js';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const configPath = process.argv[2] ?? path.join(rootDir, 'config.json');

async function main() {
  const config = await loadConfig(configPath);

  const logsDir = path.join(rootDir, 'logs');
  await mkdir(logsDir, { recursive: true });
  const auditPath = path.join(logsDir, 'events.jsonl');

  const queue = createQueue({
    handler: (job) => reviewJob(job, { config, rootDir }),
    audit: (entry) => {
      appendFile(auditPath, `${JSON.stringify(entry)}\n`).catch((err) => {
        console.error('[audit] 写入失败:', err.message);
      });
    },
  });

  const server = createServer({ config, queue });
  server.listen(config.port, () => {
    console.log(`[index] Gitee PR 审查服务已启动: http://0.0.0.0:${config.port}`);
    console.log(`[index] webhook 地址: POST /webhook | 状态: GET /status | 存活: GET /health`);
    console.log(`[index] dryRun=${config.dryRun}，审查超时 ${config.reviewTimeoutMs / 60000} 分钟，审计日志 ${auditPath}`);
  });

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n[index] 收到 ${signal}，停止接收新请求…`);
    server.close();
    const { pending, current } = queue.status();
    if (current || pending > 0) {
      console.log(`[index] 等待当前任务完成（进行中: ${current ? `PR#${current.number}` : '无'}，排队: ${pending}）；再按一次 Ctrl+C 强制退出`);
      process.once(signal, () => process.exit(1));
      await queue.idle();
    }
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[index] 启动失败:', err.message);
  process.exit(1);
});
