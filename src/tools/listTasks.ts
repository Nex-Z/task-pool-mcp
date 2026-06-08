import { z } from "zod";
import { listIssues } from "../github.js";
import { parseDependsOn, Task, TaskStatus, STATUS_LABELS, LABEL_TO_STATUS } from "../models.js";

export const listTasksSchema = z.object({
  status: z.enum([
    "available",
    "assigned",
    "in-progress",
    "in-review",
    "blocked",
    "done",
    "all",
  ]).optional().default("all"),
  assignee: z.string().nullable().optional(),
});

export type ListTasksInput = z.infer<typeof listTasksSchema>;

export async function listTasks(input: ListTasksInput): Promise<Task[]> {
  const { status, assignee } = input;

  const labels =
    status === "all" ? undefined : STATUS_LABELS[status as TaskStatus];

  const state: "open" | "closed" | "all" =
    status === "done" || status === "all" ? "all" : "open";

  const issues = await listIssues({
    state,
    labels,
    assignee: assignee ?? undefined,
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

    return {
      issue_number: issue.number,
      title: issue.title,
      description: issue.body ?? "",
      status: taskStatus,
      priority: (issueLabels.find((l) =>
        ["p0", "p1", "p2"].includes(l)
      ) as "p0" | "p1" | "p2") ?? "p2",
      assignee: issue.assignee?.login ?? null,
      depends_on: parseDependsOn(issue.body ?? ""),
      url: issue.html_url,
    };
  });

  return tasks;
}
