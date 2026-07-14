import http from 'node:http';
import { parseWebhook, verifyToken } from './payload.js';

const DEFAULT_MAX_BODY = 1024 * 1024; // 1MB

/**
 * HTTP 监听：POST /webhook 校验 → 解析 → 入队 → 立即 200。
 * 审查本身在队列 worker 中异步进行，webhook 响应不等待。
 */
export function createServer({ config, queue, logger = console }) {
  const maxBody = config.maxBodyBytes ?? DEFAULT_MAX_BODY;

  return http.createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') {
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'GET' && req.url === '/status') {
        return sendJson(res, 200, queue.status());
      }
      if (req.method === 'POST' && req.url === '/webhook') {
        return await handleWebhook(req, res);
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      logger.error('[server] 请求处理异常:', err?.message ?? err);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal error' });
    }
  });

  async function handleWebhook(req, res) {
    if (!verifyToken(req.headers['x-gitee-token'], config.webhookPassword)) {
      logger.warn('[server] webhook 密码校验失败，来源:', req.socket.remoteAddress);
      return sendJson(res, 401, { error: 'invalid token' });
    }

    let raw;
    try {
      raw = await readBody(req, maxBody);
    } catch (err) {
      return sendJson(res, 413, { error: err.message });
    }

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return sendJson(res, 400, { error: 'invalid JSON' });
    }

    const result = parseWebhook(body);
    if (result.kind === 'invalid') {
      logger.warn('[server] payload 不完整:', result.error);
      return sendJson(res, 400, { error: result.error });
    }
    if (result.kind === 'ignored') {
      // 返回 200，避免 Gitee 将该 webhook 标记为投递失败
      return sendJson(res, 200, { queued: false, reason: result.reason });
    }

    queue.push(result.job);
    logger.info(`[server] 已入队: ${result.job.owner}/${result.job.repo} PR#${result.job.number} (${result.job.action})`);
    return sendJson(res, 200, { queued: true, pr: result.job.number });
  }
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(payload);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`body 超过 ${limit} 字节上限`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}
