import { z } from "zod";
import { octokit, owner, repo } from "../github.js";
import { injectDependsOn, STATUS_LABELS, type TaskStatus } from "../models.js";

export const createTaskSchema = z.object({
  title: z.string().min(1),
  description: z.string(),
  assignee: z.string().nullable().optional(),
  priority: z.enum(["p0", "p1", "p2"]).optional().default("p2"),
  depends_on: z.array(z.number().int().positive()).optional().default([]),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export async function createTask(input: CreateTaskInput) {
  const { title, description, assignee, priority, depends_on } = input;

  // Check dependencies
  let allClosed = true;
  for (const dep of depends_on) {
    try {
      const { data: depIssue } = await octokit.rest.issues.get({
        owner,
        repo,
        issue_number: dep,
      });
      if (depIssue.state !== "closed") {
        allClosed = false;
        break;
      }
    } catch {
      // If issue doesn't exist, treat as not closed (safe fallback)
      allClosed = false;
      break;
    }
  }

  const status: TaskStatus = allClosed
    ? assignee
      ? "assigned"
      : "available"
    : "blocked";
  const labels: string[] = [priority, STATUS_LABELS[status]];

  const body = injectDependsOn(description, depends_on);

  const { data: issue } = await octokit.rest.issues.create({
    owner,
    repo,
    title,
    body,
    labels,
    assignee: assignee ?? undefined,
  });

  return {
    issue_number: issue.number,
    url: issue.html_url,
    status,
  };
}
