import { z } from "zod";
import { listIssues } from "../github.js";
import { parseDependsOn, Task, TaskStatus, LABEL_TO_STATUS } from "../models.js";

export const getBoardSchema = z.object({
  group_by: z.enum(["status", "assignee", "priority"]).optional().default("status"),
});

export type GetBoardInput = z.infer<typeof getBoardSchema>;

type BoardGroup = Record<string, Task[]>;

export async function getBoard(input: GetBoardInput): Promise<BoardGroup> {
  const { group_by } = input;

  const issues = await listIssues({ state: "open" });

  const tasks: Task[] = issues
    .filter((issue) => {
      const labels = Array.isArray(issue.labels)
        ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
        : [];
      return labels.some((l) => l.startsWith("tp:"));
    })
    .map((issue) => {
      const labels = Array.isArray(issue.labels)
        ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
        : [];
      const status =
        labels.find((name) => name in LABEL_TO_STATUS)
          ? LABEL_TO_STATUS[labels.find((name) => name in LABEL_TO_STATUS)!]
          : ("pending" as TaskStatus);
      return {
        issue_number: issue.number,
        title: issue.title,
        description: issue.body ?? "",
        status,
        priority: (labels.find((l) =>
          ["p0", "p1", "p2"].includes(l)
        ) as "p0" | "p1" | "p2") ?? "p2",
        assignee: issue.assignee?.login ?? null,
        depends_on: parseDependsOn(issue.body ?? ""),
        url: issue.html_url,
      };
    });

  const board: BoardGroup = {};

  for (const task of tasks) {
    const key =
      group_by === "status"
        ? task.status
        : group_by === "assignee"
        ? task.assignee ?? "未分配"
        : task.priority;
    if (!board[key]) board[key] = [];
    board[key].push(task);
  }

  return board;
}
