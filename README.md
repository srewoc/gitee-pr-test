# Gitee PR 自动审查服务

监听 Gitee webhook（经内网穿透到本机 46657 端口），PR 创建/更新后自动入队，串行调用 Claude Code 审查并把结论（通过 / 驳回 / 待定）评论到 PR。

## 架构

```
Gitee PR 事件 → webhook（密码模式）→ POST :46657/webhook
  → 校验 X-Gitee-Token → 解析 payload → 入队 → 立即返回 200
  → 串行 worker：克隆缓存 + fetch PR 头 + 独立 worktree
  → spawn `claude -p`（独立上下文窗口）执行 prompts/review-prompt.md
  → Claude 用 Gitee MCP 发评论 → 清理 worktree → 下一个任务
```

| 文件 | 职责 |
|---|---|
| `src/server.js` | HTTP 监听、密码校验、入队后立即 200 |
| `src/payload.js` | Gitee payload 解析/过滤（仅 merge_request_hooks 的 open/reopen/update） |
| `src/queue.js` | 内存 FIFO + 串行 worker，任务失败不中断，审计写 `logs/events.jsonl` |
| `src/workspace.js` | 仓库克隆缓存（`repos/`）+ 每次审查独立 worktree（`worktrees/`） |
| `src/review.js` | 组装提示词、spawn `claude -p`（工具白名单 + 超时），输出写 `logs/pr-N-时间戳.log` |
| `prompts/review-prompt.md` | 审查工作流提示词（硬性 git 检查 → 其他 PR 冲突 → 代码审查 → 发评论） |

## 使用

### Windows（一键启动）

双击 `start.bat`：
- 首次运行会自动生成 `config.json` 并用记事本打开，填好 `webhookPassword` 后保存，再双击一次即启动
- 自动检查 node / git / claude 是否安装
- 服务异常退出后 5 秒自动重启；关闭窗口即停止服务

### Linux / macOS

```bash
cp config.example.json config.json   # 填 webhookPassword；giteeToken 留空则用环境变量 GITEE_ACCESS_TOKEN
npm start                            # 前台运行；npm start -- /path/to/other-config.json 可指定配置
npm test                             # 单元测试
```

Gitee 仓库 → 管理 → WebHooks：URL 填穿透地址 + `/webhook`，选择「密码」模式并填入与 `webhookPassword` 一致的密码，勾选 Pull Request 事件。

接口：`POST /webhook`（Gitee 回调）、`GET /status`（队列状态）、`GET /health`（存活）。

## 配置项

| 字段 | 说明 | 默认 |
|---|---|---|
| `port` | 监听端口 | 46657 |
| `webhookPassword` | Gitee webhook 密码（必填） | — |
| `giteeToken` | 克隆私有仓库用；空则读 `GITEE_ACCESS_TOKEN` | 空 |
| `reviewTimeoutMs` | 单次审查超时 | 30 分钟 |
| `claudeArgs` | 传给 claude CLI 的附加参数，如 `["--model", "..."]` | `[]` |
| `dryRun` | true 时只入队不调 claude，用于联调 | false |

## 前置条件

- `claude` CLI 已安装并登录；Gitee MCP 已配置（本机为全局 `gitee` server，`npx @gitee/mcp-gitee`），headless `claude -p` 会自动继承
- Gitee token 需有目标仓库的读取 + PR 评论权限

## 安全说明

- webhook 用密码模式校验（恒定时间比对），错误密码返回 401
- `config.json`、`logs/`、`repos/`、`worktrees/` 均已 gitignore，密码与 token 不入库
- git 错误信息中的 token 自动脱敏
- claude 以 `--allowedTools` 白名单运行（git/常见构建测试命令/只读工具/Gitee MCP），未用 skip-permissions
