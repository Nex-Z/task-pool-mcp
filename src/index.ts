#!/usr/bin/env tsx
import "dotenv/config";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { IssueLockBusyError } from "./locks.js";

import { createTask, createTaskSchema } from "./tools/createTask.js";
import { initTaskPool, initTaskPoolSchema } from "./tools/initTaskPool.js";
import { listTasks, listTasksSchema } from "./tools/listTasks.js";
import { claimTask, claimTaskSchema } from "./tools/claimTask.js";
import { updateProgress, updateProgressSchema } from "./tools/updateProgress.js";
import { completeTask, completeTaskSchema } from "./tools/completeTask.js";
import { getBoard, getBoardSchema } from "./tools/getBoard.js";
import { reclaimTask, reclaimTaskSchema } from "./tools/reclaimTask.js";
import { sweepStaleTasks, sweepStaleTasksSchema } from "./tools/sweepStaleTasks.js";

const server = new Server(
  { name: "task-pool-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "init_task_pool",
        description: "初始化当前项目任务池：创建缺失 labels，并检查 Git ref lock 权限。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选，默认 TASK_POOL_PROJECT）" },
            actor: { type: "string", description: "执行初始化的 leader actor（配置 leaders 后必填）" },
            check_lock: { type: "boolean", description: "是否检查 Git ref lock 权限" },
          },
        },
      },
      {
        name: "create_task",
        description: "Leader 创建新任务，可指定依赖关系。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            title: { type: "string", description: "任务标题" },
            description: { type: "string", description: "任务描述" },
            actor: { type: "string", description: "创建任务的 leader 用户名（配置 TASK_POOL_LEADERS 后必填）" },
            assigned_to: { type: ["string", "null"], description: "内部指定 actor / 昵称 / agent id（可选）" },
            required_roles: { type: "array", items: { type: "string" }, description: "可认领此任务的职位/角色列表（可选）" },
            github_assignee: { type: ["string", "null"], description: "可选 GitHub assignee，仅用于 GitHub 展示/通知" },
            assignee: { type: ["string", "null"], description: "兼容字段，等同 assigned_to" },
            priority: { type: "string", enum: ["p0", "p1", "p2"], description: "优先级，p0=阻塞发版，p1=当前迭代，p2=可延后" },
            depends_on: { type: "array", items: { type: "number" }, description: "前置任务的 issue number 数组" },
            lease_minutes: { type: "number", description: "指派任务的 lease 有效分钟数（默认 120）" },
          },
          required: ["title", "description"],
        },
      },
      {
        name: "list_tasks",
        description: "按状态或指派者列出任务。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            status: { type: "string", enum: ["available", "assigned", "in-progress", "in-review", "blocked", "done", "all"], description: "过滤状态" },
            assigned_to: { type: ["string", "null"], description: "过滤内部 actor / agent id" },
            roles: { type: "array", items: { type: "string" }, description: "按职位/角色过滤可见任务" },
            assignee: { type: ["string", "null"], description: "兼容字段，等同 assigned_to" },
          },
        },
      },
      {
        name: "claim_task",
        description: "Worker / AI Agent 认领可用任务。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            issue_number: { type: "number", description: "要认领的 issue number" },
            actor: { type: "string", description: "认领者 actor / 昵称 / agent id" },
            roles: { type: "array", items: { type: "string" }, description: "认领者职位/角色列表" },
            github_assignee: { type: ["string", "null"], description: "可选 GitHub assignee，仅用于 GitHub 展示/通知" },
            assignee: { type: "string", description: "兼容字段，等同 actor" },
            lease_minutes: { type: "number", description: "认领 lease 有效分钟数（默认 120）" },
          },
          required: ["issue_number"],
        },
      },
      {
        name: "update_progress",
        description: "更新任务进度并追加评论。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            issue_number: { type: "number", description: "任务 issue number" },
            message: { type: "string", description: "进度说明" },
            set_status: { type: ["string", "null"], enum: ["in-progress", "in-review", null], description: "更新状态（可选）" },
            actor: { type: "string", description: "更新者 actor / 昵称 / agent id（可选，默认 TASK_POOL_ACTOR）" },
            lease_minutes: { type: "number", description: "刷新后的 lease 有效分钟数（默认 120）" },
          },
          required: ["issue_number", "message"],
        },
      },
      {
        name: "complete_task",
        description: "Leader Review 通过后完成任务，自动解锁下游阻塞任务。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            issue_number: { type: "number", description: "任务 issue number" },
            summary: { type: "string", description: "完成总结" },
            actor: { type: "string", description: "执行完成操作的 leader 用户名（配置 TASK_POOL_LEADERS 后必填）" },
          },
          required: ["issue_number", "summary"],
        },
      },
      {
        name: "reclaim_task",
        description: "回收 lease 过期或被强制释放的任务，可恢复到 available 或重新指派。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            issue_number: { type: "number", description: "任务 issue number" },
            actor: { type: "string", description: "执行回收的人或 agent（可选）" },
            reason: { type: "string", description: "回收原因" },
            assigned_to: { type: ["string", "null"], description: "重新指派给内部 actor / agent id；为空则释放到 available" },
            github_assignee: { type: ["string", "null"], description: "可选 GitHub assignee，仅用于展示/通知" },
            assignee: { type: ["string", "null"], description: "兼容字段，等同 assigned_to" },
            force: { type: "boolean", description: "是否忽略 lease 未过期限制" },
            lease_minutes: { type: "number", description: "重新指派时的 lease 有效分钟数（默认 120）" },
          },
          required: ["issue_number"],
        },
      },
      {
        name: "sweep_stale_tasks",
        description: "批量扫描 lease 过期任务并回收到 available；支持 dry run。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            actor: { type: "string", description: "执行扫描的 leader 用户名（配置 TASK_POOL_LEADERS 后必填）" },
            reason: { type: "string", description: "回收原因" },
            dry_run: { type: "boolean", description: "只列出将被回收的任务，不实际修改" },
            limit: { type: "number", description: "最多回收任务数（默认 50，最大 100）" },
            statuses: {
              type: "array",
              items: { type: "string", enum: ["assigned", "in-progress", "in-review"] },
              description: "要扫描的状态列表",
            },
          },
        },
      },
      {
        name: "get_board",
        description: "获取任务看板，按状态/指派者/优先级分组。",
        inputSchema: {
          type: "object",
          properties: {
            project: { type: "string", description: "项目 profile 名称（可选）" },
            group_by: { type: "string", enum: ["status", "assignee", "assigned_to", "role", "priority"], description: "分组维度" },
          },
        },
      },
    ],
  };
});

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    switch (name) {
      case "init_task_pool": {
        const input = initTaskPoolSchema.parse(args ?? {});
        const result = await initTaskPool(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "create_task": {
        const input = createTaskSchema.parse(args);
        const result = await createTask(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "list_tasks": {
        const input = listTasksSchema.parse(args ?? {});
        const result = await listTasks(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "claim_task": {
        const input = claimTaskSchema.parse(args);
        const result = await claimTask(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "update_progress": {
        const input = updateProgressSchema.parse(args);
        const result = await updateProgress(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "complete_task": {
        const input = completeTaskSchema.parse(args);
        const result = await completeTask(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "reclaim_task": {
        const input = reclaimTaskSchema.parse(args);
        const result = await reclaimTask(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "sweep_stale_tasks": {
        const input = sweepStaleTasksSchema.parse(args ?? {});
        const result = await sweepStaleTasks(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      case "get_board": {
        const input = getBoardSchema.parse(args ?? {});
        const result = await getBoard(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err: any) {
    if (err instanceof IssueLockBusyError) {
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({
              error: "lock_busy",
              issue_number: err.issueNumber,
              lock_expires_at: err.expiresAt,
            }),
          },
        ],
        isError: true,
      };
    }
    const message = err?.message ?? String(err);
    return { content: [{ type: "text", text: JSON.stringify({ error: message }) }], isError: true };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("Server error:", err);
  process.exit(1);
});
