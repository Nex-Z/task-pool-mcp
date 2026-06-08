# task-pool-mcp

基于 GitHub Issues 的 AI 开发团队任务池。Leader 发布任务，Worker（人或 AI Agent）认领并执行，支持任务依赖关系，AI 完成后由人 Review。通过 MCP 协议接入任意 vibe coding 工具（Claude Code、Cursor、Windsurf 等）。

## 快速开始

### 1. 安装

```bash
npx task-pool-mcp
```

或直接克隆后运行：

```bash
git clone <repo>
cd task-pool-mcp
npm install
```

### 2. 配置环境变量

复制 `.env.example` 为 `.env` 并填写：

```bash
GITHUB_TOKEN=ghp_xxxx        # GitHub Personal Access Token
GITHUB_REPO=owner/repo-name  # 目标仓库
TASK_POOL_PROJECT=default    # 默认项目 profile
TASK_POOL_ACTOR=worker-01    # 默认 actor，可用昵称/id/岗位实例
TASK_POOL_LEADERS=alice,bob  # Leader 用户名，配置后 create/complete/reclaim/sweep 需要 actor 命中
TASK_POOL_LOCK_TTL_MINUTES=10 # Git ref 锁自动过期时间
```

Token 需要 `repo` 权限以读写 Issues。

也可以用 `TASK_POOL_CONFIG=./task-pool.config.json` 管多个项目和 actor：

```json
{
  "defaultProject": "app",
  "defaultActor": "frontend-01",
  "projects": {
    "app": { "repo": "owner/app", "leaders": ["lead"] },
    "api": { "repo": "owner/api", "leaders": ["lead"] }
  },
  "actors": {
    "frontend-01": { "roles": ["frontend"], "githubAssignee": "octocat" },
    "review-lead": { "roles": ["leader"] }
  }
}
```

`actor` 是任务池内部身份，可以是职位实例、昵称或 agent id；`required_roles` 用于限制哪些职位能认领任务；`githubAssignee` 只是可选的 GitHub 展示/通知身份。

### 3. 接入 MCP

在 Claude Code / Cursor / Windsurf 的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "task-pool": {
      "command": "npx",
      "args": ["task-pool-mcp"],
      "env": {
        "GITHUB_TOKEN": "ghp_xxxx",
        "GITHUB_REPO": "owner/repo-name"
      }
    }
  }
}
```

## 任务状态机

```
pending → available → assigned → in-progress → in-review → done
                ↑                                    |
             blocked ←──────────────────────────────┘（Review 不通过回退）
                |
         （前置任务 done 后自动解锁 → available/assigned）
```

`assigned` / `in-progress` / `in-review` 任务会写入 lease/heartbeat 元数据。Worker 每次调用 `update_progress` 会刷新 heartbeat；lease 过期后可通过 `reclaim_task` 回收到 `available`，或重新指派给其他人。

高并发认领使用 Git ref 锁：每个 issue 操作前会临时创建 `refs/tags/task-pool-locks/issue-<number>`，同一任务同时只有一个 agent 能进入关键写入区。异常残留的锁会按 `TASK_POOL_LOCK_TTL_MINUTES` 过期后自动清理。

| 状态        | label            |
|-------------|------------------|
| pending     | `tp:pending`     |
| blocked     | `tp:blocked`     |
| available   | `tp:available`   |
| assigned    | `tp:assigned`    |
| in-progress | `tp:in-progress` |
| in-review   | `tp:in-review`   |
| done        | `tp:done`        |

## MCP Tools

| Tool            | 调用者        | 说明                            |
|-----------------|---------------|---------------------------------|
| `init_task_pool` | Leader       | 自动创建 labels 并检查锁权限     |
| `create_task`   | Leader        | 创建任务，支持依赖和优先级      |
| `list_tasks`    | 任何人        | 按状态/指派者过滤任务列表       |
| `claim_task`    | Worker/AI     | 认领可用任务                    |
| `update_progress` | Worker/AI   | 更新进度并追加评论              |
| `complete_task` | Leader        | Review 通过后完成并解锁下游任务 |
| `reclaim_task` | Leader        | 回收 lease 过期或强制释放的任务 |
| `sweep_stale_tasks` | Leader   | 批量扫描并回收 lease 过期任务   |
| `get_board`     | Leader        | 按维度分组查看任务看板          |

## 角色指南

- **Leader**: 参考 `skills/leader.md`
- **Worker / AI Agent**: 参考 `skills/worker.md`

## 技术栈

- TypeScript (Node.js 18+)
- `@modelcontextprotocol/sdk`
- `@octokit/rest`
- 开发环境使用 `tsx`，发布包运行编译后的 `dist`
