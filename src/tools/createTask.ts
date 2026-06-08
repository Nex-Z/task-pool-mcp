import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertLeader, getActorProfile } from "../config.js";
import { fetchIssue, getGithubContext } from "../github.js";
import {
  DEFAULT_LEASE_MINUTES,
  injectTaskMetadata,
  STATUS_LABELS,
  type TaskMetadata,
  type TaskStatus,
  withTaskLease,
} from "../models.js";

export const createTaskSchema = z.object({
  project: z.string().min(1).optional(),
  title: z.string().min(1),
  description: z.string(),
  actor: z.string().min(1).optional(),
  assigned_to: z.string().min(1).nullable().optional(),
  required_roles: z.array(z.string().min(1)).optional().default([]),
  github_assignee: z.string().min(1).nullable().optional(),
  assignee: z.string().nullable().optional(),
  priority: z.enum(["p0", "p1", "p2"]).optional().default("p2"),
  depends_on: z.array(z.number().int().positive()).optional().default([]),
  lease_minutes: z.number().int().positive().optional().default(DEFAULT_LEASE_MINUTES),
});

export type CreateTaskInput = z.infer<typeof createTaskSchema>;

export async function createTask(input: CreateTaskInput) {
  const {
    project,
    title,
    description,
    actor,
    assignee,
    assigned_to,
    required_roles,
    github_assignee,
    priority,
    depends_on,
    lease_minutes,
  } = input;
  const assignedTo = assigned_to ?? assignee ?? undefined;
  const githubAssignee = github_assignee ?? (assignedTo ? getActorProfile(assignedTo)?.githubAssignee : undefined);
  const { octokit, owner, repo } = getGithubContext(project);

  assertLeader(actor, "create_task", project);

  // Check dependencies
  let allClosed = true;
  for (const dep of depends_on) {
    try {
      const depIssue = await fetchIssue(dep, project);
      const depLabels = Array.isArray(depIssue.labels)
        ? depIssue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
        : [];
      if (
        depIssue.state !== "closed" ||
        !depLabels.includes(STATUS_LABELS.done)
      ) {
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
    ? assignedTo
      ? "assigned"
      : "available"
    : "blocked";
  const labels: string[] = [priority, STATUS_LABELS[status]];

  let metadata: TaskMetadata = {
    depends_on,
    assigned_to: assignedTo,
    required_roles,
  };
  if (status === "assigned" && assignedTo) {
    metadata = withTaskLease(
      metadata,
      assignedTo,
      randomUUID(),
      new Date(),
      lease_minutes
    );
  }

  const body = injectTaskMetadata(description, metadata);

  const { data: issue } = await octokit.rest.issues.create({
    owner,
    repo,
    title,
    body,
    labels,
    assignee: githubAssignee ?? undefined,
  });

  return {
    issue_number: issue.number,
    url: issue.html_url,
    status,
    assigned_to: assignedTo ?? null,
    required_roles,
    github_assignee: githubAssignee ?? null,
    lease_expires_at: metadata.lease_expires_at ?? null,
  };
}
