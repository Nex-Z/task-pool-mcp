import { z } from "zod";
import { listIssues } from "../github.js";
import {
  isTaskLeaseExpired,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  STATUS_LABELS,
  Task,
  TaskStatus,
} from "../models.js";

export const listTasksSchema = z.object({
  project: z.string().min(1).optional(),
  status: z.enum([
    "available",
    "assigned",
    "in-progress",
    "in-review",
    "blocked",
    "done",
    "all",
  ]).optional().default("all"),
  assigned_to: z.string().min(1).nullable().optional(),
  roles: z.array(z.string().min(1)).optional().default([]),
  assignee: z.string().nullable().optional(),
});

export type ListTasksInput = z.infer<typeof listTasksSchema>;

export async function listTasks(input: ListTasksInput): Promise<Task[]> {
  const { project, status, assignee, assigned_to, roles } = input;
  const actorFilter = assigned_to ?? assignee ?? null;

  const labels =
    status === "all" ? undefined : STATUS_LABELS[status as TaskStatus];

  const state: "open" | "closed" | "all" =
    status === "done" || status === "all" ? "all" : "open";

  const issues = await listIssues({
    state,
    labels,
    project,
  });

  const taskIssues =
    status === "all"
      ? issues.filter((issue) => {
          const issueLabels = Array.isArray(issue.labels)
            ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
            : [];
          return issueLabels.some((name) => name in LABEL_TO_STATUS);
        })
      : issues;

  const tasks: Task[] = taskIssues.map((issue) => {
    const issueLabels = Array.isArray(issue.labels)
      ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
      : [];
    const taskStatus =
      issueLabels.find((name) => name in LABEL_TO_STATUS)
        ? LABEL_TO_STATUS[issueLabels.find((name) => name in LABEL_TO_STATUS)!]
        : ("pending" as TaskStatus);
    const metadata = parseTaskMetadata(issue.body ?? "");

    return {
      issue_number: issue.number,
      title: issue.title,
      description: issue.body ?? "",
      status: taskStatus,
      priority: (issueLabels.find((l) =>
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

  return tasks.filter((task) => {
    if (actorFilter && task.assigned_to !== actorFilter && task.claimed_by !== actorFilter) {
      return false;
    }
    if (
      roles.length > 0 &&
      task.required_roles.length > 0 &&
      !task.required_roles.some((role) => roles.includes(role))
    ) {
      return false;
    }
    return true;
  });
}
