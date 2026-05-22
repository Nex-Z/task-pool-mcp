#!/usr/bin/env tsx
import "dotenv/config";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

import { createTask, createTaskSchema } from "./tools/createTask.js";
import { listTasks, listTasksSchema } from "./tools/listTasks.js";
import { claimTask, claimTaskSchema } from "./tools/claimTask.js";
import { updateProgress, updateProgressSchema } from "./tools/updateProgress.js";
import { completeTask, completeTaskSchema } from "./tools/completeTask.js";
import { getBoard, getBoardSchema } from "./tools/getBoard.js";

const server = new Server(
  { name: "task-pool-mcp", version: "0.1.0" },
  { capabilities: { tools: {} } }
);

server.setRequestHandler(ListToolsRequestSchema, async () => {
  return {
    tools: [
      {
        name: "create_task",
        description: "Leader 创建新任务，可指定依赖关系。",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string", description: "任务标题" },
            description: { type: "string", description: "任务描述" },
            assignee: { type: ["string", "null"], description: "指派给哪位 GitHub 用户（可选）" },
            priority: { type: "string", enum: ["p0", "p1", "p2"], description: "优先级，p0=阻塞发版，p1=当前迭代，p2=可延后" },
            depends_on: { type: "array", items: { type: "number" }, description: "前置任务的 issue number 数组" },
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
            status: { type: "string", enum: ["available", "assigned", "in-progress", "in-review", "blocked", "done", "all"], description: "过滤状态" },
            assignee: { type: ["string", "null"], description: "过滤指派者" },
          },
        },
      },
      {
        name: "claim_task",
        description: "Worker / AI Agent 认领可用任务。",
        inputSchema: {
          type: "object",
          properties: {
            issue_number: { type: "number", description: "要认领的 issue number" },
            assignee: { type: "string", description: "认领者 GitHub 用户名" },
          },
          required: ["issue_number", "assignee"],
        },
      },
      {
        name: "update_progress",
        description: "更新任务进度并追加评论。",
        inputSchema: {
          type: "object",
          properties: {
            issue_number: { type: "number", description: "任务 issue number" },
            message: { type: "string", description: "进度说明" },
            set_status: { type: ["string", "null"], enum: ["in-progress", "in-review", null], description: "更新状态（可选）" },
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
            issue_number: { type: "number", description: "任务 issue number" },
            summary: { type: "string", description: "完成总结" },
          },
          required: ["issue_number", "summary"],
        },
      },
      {
        name: "get_board",
        description: "获取任务看板，按状态/指派者/优先级分组。",
        inputSchema: {
          type: "object",
          properties: {
            group_by: { type: "string", enum: ["status", "assignee", "priority"], description: "分组维度" },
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
      case "get_board": {
        const input = getBoardSchema.parse(args ?? {});
        const result = await getBoard(input);
        return { content: [{ type: "text", text: JSON.stringify(result, null, 2) }] };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  } catch (err: any) {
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
