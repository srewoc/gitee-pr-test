# Gitee PR 自动审查服务

一个运行在本地或服务器上的轻量级 Gitee Pull Request 自动审查服务。它接收 Gitee Webhook，将 PR 创建、重新打开和更新事件放入串行队列，为每次审查创建隔离的 Git worktree，再调用 Claude Code 完成检查并通过 Gitee MCP 将结果评论到 PR。

> 本项目的代码可以托管在 GitHub，但审查目标和 Webhook 来源仍是 Gitee。

## 功能特性

- 校验 Gitee Webhook 的 `X-Gitee-Token`
- 仅处理 `merge_request_hooks` 的 `open`、`reopen` 和 `update` 事件
- Webhook 入队后立即响应，耗时审查在后台串行执行
- 缓存目标仓库，并为每个任务创建独立 worktree
- 检查目标分支落后情况、合并冲突、其他 PR 文件冲突和代码问题
- 自动运行目标项目已有的测试或构建命令
- 通过 Gitee MCP 在 PR 下发布“通过 / 驳回 / 待定”评论
- 提供健康检查、队列状态、JSONL 审计日志和单次审查日志
- 支持 `dryRun`，可先验证 Webhook 链路而不调用 Claude Code
- 支持 Windows 一键启动以及 Linux/macOS 命令行启动

## 工作流程

```text
Gitee PR 事件
  -> POST /webhook
  -> 校验 X-Gitee-Token
  -> 解析并过滤事件
  -> 加入内存 FIFO 队列并返回 200
  -> 串行 worker 获取 PR 引用
  -> 创建独立 Git worktree
  -> 调用 claude -p 执行审查提示词
  -> 通过 Gitee MCP 发布 PR 评论
  -> 写入日志并清理 worktree
```

串行处理用于限制本机同时运行的 Claude Code、Git 和测试进程数量，降低多个审查任务争抢资源的风险。

## 环境要求

- Node.js 20 或更高版本
- Git
- Claude Code CLI，且已完成登录
- 已为 Claude Code 配置可用的 Gitee MCP Server
- 一个能够读取目标仓库并评论 PR 的 Gitee Access Token
- 一个可被 Gitee 访问的公网 HTTPS 地址；本机运行时可使用可信的内网穿透服务

项目没有第三方 npm 运行时依赖，因此无需先执行 `npm install`。

## 快速开始

### 1. 获取项目

```bash
git clone <your-github-repository-url>
cd gitee-pr-test
```

### 2. 创建配置

Linux/macOS：

```bash
cp config.example.json config.json
```

Windows PowerShell：

```powershell
Copy-Item config.example.json config.json
```

至少需要修改 `webhookPassword`。联调阶段建议保留 `dryRun: true`，确认 Webhook 能正常入队后再改为 `false`。

```json
{
  "port": 46657,
  "webhookPassword": "请替换为随机且足够长的密码",
  "giteeToken": "",
  "reviewTimeoutMs": 1800000,
  "claudeArgs": [],
  "dryRun": true
}
```

`giteeToken` 为空时，服务会读取环境变量 `GITEE_ACCESS_TOKEN`。推荐使用环境变量，避免令牌出现在配置文件中：

```bash
export GITEE_ACCESS_TOKEN="your-token"
npm start
```

### 3. 启动服务

Linux/macOS：

```bash
npm start
```

也可以指定其他配置文件：

```bash
npm start -- /absolute/path/to/config.json
```

Windows 可双击 `start.bat`。首次运行时脚本会生成并打开 `config.json`；完成配置后再次运行即可。服务异常退出后，脚本会等待 5 秒并重启。

### 4. 配置 Gitee Webhook

在目标 Gitee 仓库中进入“管理 -> WebHooks”，创建 Webhook：

1. URL 填写公网服务地址，例如 `https://review.example.com/webhook`。
2. 选择密码验证方式。
3. 密码填写与 `config.json` 中 `webhookPassword` 相同的值。
4. 勾选 Pull Request 事件。
5. 保存后发送测试请求，并通过 `/status` 或日志确认任务是否入队。

正式启用前，将 `dryRun` 改为 `false` 并重启服务。

## 配置说明

| 字段 | 类型 | 必填 | 默认值 | 说明 |
| --- | --- | --- | --- | --- |
| `port` | integer | 否 | `46657` | HTTP 监听端口，范围 `1-65535` |
| `webhookPassword` | string | 是 | 无 | 用于校验 `X-Gitee-Token`，不能为空 |
| `giteeToken` | string | 否 | 空 | 私有仓库拉取令牌；为空时读取 `GITEE_ACCESS_TOKEN` |
| `reviewTimeoutMs` | integer | 否 | `1800000` | 单次 Claude Code 审查超时，单位毫秒 |
| `maxBodyBytes` | integer | 否 | `1048576` | Webhook 请求体大小上限，默认 1 MiB |
| `claudeArgs` | string[] | 否 | `[]` | 追加到 `claude` CLI 的参数，例如模型参数 |
| `dryRun` | boolean | 否 | `false` | 为 `true` 时仅验证接收和排队，不准备仓库或调用 Claude Code |

示例文件为了防止误调用，将 `dryRun` 设置为 `true`；代码默认值是 `false`。

## HTTP 接口

### `POST /webhook`

接收 Gitee Webhook。请求必须携带正确的 `X-Gitee-Token`。

| 状态码 | 含义 |
| --- | --- |
| `200` | 任务已入队，或事件合法但不属于需要处理的动作 |
| `400` | JSON 非法或缺少必要字段 |
| `401` | Webhook 密码错误 |
| `413` | 请求体超过配置上限 |
| `500` | 服务内部错误 |

### `GET /health`

存活检查：

```json
{"ok":true}
```

### `GET /status`

返回等待任务数、当前任务和最近 20 条完成记录：

```json
{
  "pending": 0,
  "current": null,
  "recent": []
}
```

`/status` 当前没有鉴权。部署到公网时，建议由反向代理限制该接口的访问来源。

## 审查规则

默认提示词位于 `prompts/review-prompt.md`，主要执行以下步骤：

1. 通过 Gitee MCP 获取 PR 信息和 diff。
2. 检查 PR 是否落后于目标分支。
3. 尝试本地合并目标分支以检测冲突。
4. 对比其他开放 PR 的变更文件。
5. 审查严重缺陷，并运行项目已有测试或构建命令。
6. 将结论、判定依据、测试结果和改进建议作为一条评论发布到 PR。

提示词约束 Claude Code 只读代码并发表评论，不允许 push、合并、关闭或修改 PR。可按团队规则修改该文件，但应保留明确的权限边界。

## 目录结构

```text
.
├── prompts/
│   └── review-prompt.md    # Claude Code 审查提示词
├── src/
│   ├── config.js           # 配置加载与校验
│   ├── index.js            # 应用入口和优雅退出
│   ├── payload.js          # Webhook 鉴权、解析与过滤
│   ├── queue.js            # 内存 FIFO 串行队列
│   ├── review.js           # Claude Code 调用与日志
│   ├── server.js           # HTTP 服务
│   └── workspace.js        # 仓库缓存和 worktree 生命周期
├── test/                   # Node.js 内置测试
├── config.example.json     # 配置模板
├── start.bat               # Windows 启动脚本
└── package.json
```

运行时会创建以下已被 Git 忽略的内容：

| 路径 | 内容 |
| --- | --- |
| `config.json` | 本机配置和可能存在的密钥 |
| `logs/events.jsonl` | 入队、开始、完成和失败事件 |
| `logs/pr-*.log` | 每次 Claude Code 审查的标准输出和错误输出 |
| `repos/` | 按仓库保存的 Git 克隆缓存 |
| `worktrees/` | 审查期间使用的临时 worktree |

## 测试

```bash
npm test
```

测试覆盖 Webhook 解析与密码校验、串行队列、提示词渲染以及 HTTP 接口。测试使用 Node.js 内置测试运行器，不需要额外测试框架。

## 安全说明

- `config.json`、令牌、日志、仓库缓存和 worktree 不应提交到 Git；这些路径已写入 `.gitignore`。
- Webhook 密码使用恒定时间比较，但仍应使用随机长密码并通过 HTTPS 传输。
- Git 错误日志会对配置中的 Gitee Token 做脱敏处理。
- Claude Code 使用工具白名单启动，没有启用跳过权限检查的参数。
- 运行审查意味着会执行目标 PR 仓库内定义的测试或构建命令。仅对可信仓库启用，并建议在隔离的低权限账号、容器或专用主机中运行。
- 不要将 `/status`、审查日志或仓库缓存直接暴露给不可信用户。

## 部署建议

- 使用 systemd、Docker 或其他进程管理器保证服务异常退出后可恢复。
- 在服务前配置 Caddy、Nginx 等反向代理，终止 HTTPS 并限制请求体大小。
- 只对 Gitee 暴露 `/webhook`；限制 `/status` 的公网访问。
- 定期清理 `logs/`，并监控 `repos/` 的磁盘占用。
- 服务队列保存在内存中，进程重启后尚未执行的任务会丢失；需要强可靠性时应替换为持久化队列。
- 当前只启用一个 worker，适合中低频 PR 审查，不适合高并发场景。

## 常见问题

### Webhook 返回 401

确认 Gitee Webhook 使用密码模式，并且密码与 `webhookPassword` 完全一致。反向代理还需要保留 `X-Gitee-Token` 请求头。

### Webhook 成功但没有执行审查

先检查 `config.json` 中是否仍为 `dryRun: true`，再查看 `GET /status`、控制台输出和 `logs/events.jsonl`。

### 私有仓库拉取失败

确认 `giteeToken` 或 `GITEE_ACCESS_TOKEN` 已设置，令牌拥有目标仓库读取权限，并且 `project.git_http_url` 可从运行主机访问。

### Claude Code 启动失败

执行 `claude --version` 确认 CLI 在服务进程的 `PATH` 中，并确认已登录、Gitee MCP 可用且工具名称与当前 Claude Code 配置匹配。详细错误见对应的 `logs/pr-*.log`。

### PR 没有出现评论

确认 Gitee Token 有评论 PR 的权限，并查看审查日志中 Gitee MCP 的调用结果。只有 `dryRun: false` 时才会调用 Claude Code。

## 已知限制

- 仅支持 Gitee PR Webhook，不接收 GitHub Pull Request Webhook。
- 队列和最近任务状态不持久化。
- 同一个 PR 的连续更新事件不会自动合并或去重。
- `/status` 没有内置鉴权。
- 自动评论依赖本机 Claude Code 和 Gitee MCP 的可用性及兼容性。

## License

当前仓库尚未声明开源许可证。在添加许可证前，默认保留全部权利；如计划公开供他人使用，请根据实际授权意图补充合适的 `LICENSE` 文件。
