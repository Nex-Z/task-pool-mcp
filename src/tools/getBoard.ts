import { z } from "zod";
import { listIssues } from "../github.js";
import {
  isTaskLeaseExpired,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  Task,
  TaskStatus,
} from "../models.js";

export const getBoardSchema = z.object({
  project: z.string().min(1).optional(),
  group_by: z.enum(["status", "assignee", "assigned_to", "role", "priority"]).optional().default("status"),
});

export type GetBoardInput = z.infer<typeof getBoardSchema>;

type BoardGroup = Record<string, Task[]>;

export async function getBoard(input: GetBoardInput): Promise<BoardGroup> {
  const { project, group_by } = input;

  const issues = await listIssues({ state: "open", project });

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
      const metadata = parseTaskMetadata(issue.body ?? "");
      return {
        issue_number: issue.number,
        title: issue.title,
        description: issue.body ?? "",
        status,
        priority: (labels.find((l) =>
          ["p0", "p1", "p2"].includes(l)
        ) as "p0" | "p1" | "p2") ?? "p2",
        assignee: issue.assignee?.login ?? null,
        assigned_to: metadata.assigned_to ?? null,
        required_roles: metadata.required_roles ?? [],
        depends_on: metadata.depends_on,
        claim_id: metadata.claim_id ?? null,
        claimed_by: metadata.claimed_by ?? null,
        claimed_at: metadata.claimed_at ?? null,
        heartbeat_at: metadata.heartbeat_at ?? null,
        lease_expires_at: metadata.lease_expires_at ?? null,
        lease_expired: isTaskLeaseExpired(metadata),
        url: issue.html_url,
      };
    });

  const board: BoardGroup = {};

  for (const task of tasks) {
    const key =
      group_by === "status"
        ? task.status
        : group_by === "assignee" || group_by === "assigned_to"
        ? task.assigned_to ?? task.claimed_by ?? task.assignee ?? "未分配"
        : group_by === "role"
        ? task.required_roles.length > 0 ? task.required_roles.join(",") : "any"
        : task.priority;
    if (!board[key]) board[key] = [];
    board[key].push(task);
  }

  return board;
}
