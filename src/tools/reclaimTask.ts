import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertLeader, getActorProfile, resolveActor } from "../config.js";
import { addComment, fetchIssue, getGithubContext } from "../github.js";
import { withIssueLock } from "../locks.js";
import {
  clearTaskLease,
  DEFAULT_LEASE_MINUTES,
  injectTaskMetadata,
  isTaskLeaseExpired,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  STATUS_LABELS,
  type TaskStatus,
  withTaskLease,
} from "../models.js";

export const reclaimTaskSchema = z.object({
  project: z.string().min(1).optional(),
  issue_number: z.number().int().positive(),
  actor: z.string().min(1).optional(),
  reason: z.string().optional().default("lease expired"),
  assigned_to: z.string().min(1).nullable().optional(),
  github_assignee: z.string().min(1).nullable().optional(),
  assignee: z.string().min(1).nullable().optional(),
  force: z.boolean().optional().default(false),
  lease_minutes: z.number().int().positive().optional().default(DEFAULT_LEASE_MINUTES),
});

export type ReclaimTaskInput = z.infer<typeof reclaimTaskSchema>;

export async function reclaimTask(input: ReclaimTaskInput) {
  const {
    project,
    issue_number,
    actor,
    reason,
    assignee,
    assigned_to,
    github_assignee,
    force,
    lease_minutes,
  } = input;
  const resolvedActor = resolveActor(actor);
  const assignedTo = assigned_to ?? assignee ?? undefined;
  const githubAssignee = github_assignee ?? (assignedTo ? getActorProfile(assignedTo)?.githubAssignee : undefined);
  const { octokit, owner, repo } = getGithubContext(project);

  assertLeader(resolvedActor, "reclaim_task", project);

  return withIssueLock(project, issue_number, resolvedActor, async () => {
  const issue = await fetchIssue(issue_number, project);
  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
    : [];
  const statusLabel = labels.find((name) => name in LABEL_TO_STATUS);
  const currentStatus = statusLabel
    ? LABEL_TO_STATUS[statusLabel]
    : ("pending" as TaskStatus);

  if (issue.state === "closed" || currentStatus === "done") {
    return { error: "task_done" as const };
  }

  if (!["assigned", "in-progress", "in-review"].includes(currentStatus)) {
    return {
      error: "not_reclaimable" as const,
      current_status: currentStatus,
    };
  }

  const metadata = parseTaskMetadata(issue.body ?? "");
  const leaseExpired = isTaskLeaseExpired(metadata);
  if (!force && !leaseExpired) {
    return {
      error: metadata.lease_expires_at ? "lease_active" as const : "lease_missing" as const,
      lease_expires_at: metadata.lease_expires_at ?? null,
    };
  }

  const nextStatus: TaskStatus = assignedTo ? "assigned" : "available";
  const nextMetadata = assignedTo
    ? withTaskLease(
        { ...metadata, assigned_to: assignedTo },
        assignedTo,
        randomUUID(),
        new Date(),
        lease_minutes
      )
    : clearTaskLease({ ...metadata, assigned_to: undefined });
  const statusLabels = Object.values(STATUS_LABELS);
  const nextLabels = labels
    .filter((l) => !statusLabels.includes(l))
    .concat(STATUS_LABELS[nextStatus]);

  await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    labels: nextLabels,
    body: injectTaskMetadata(issue.body ?? "", nextMetadata),
    assignee: githubAssignee ?? undefined,
  });

  if (!githubAssignee) {
    const assignees = issue.assignees?.map((item) => item.login).filter(Boolean) ?? [];
    if (assignees.length > 0) {
      await octokit.rest.issues.removeAssignees({
        owner,
        repo,
        issue_number,
        assignees,
      });
    }
  }

  const actorText = resolvedActor ? `${resolvedActor} ` : "";
  await addComment(
    issue_number,
    `♻️ ${actorText}回收了此任务，当前状态：${nextStatus}\n\nReason: ${reason}`,
    project
  );

  return {
    success: true as const,
    status: nextStatus,
    assigned_to: assignedTo ?? null,
    github_assignee: githubAssignee ?? null,
    reclaimed_from: metadata.claimed_by ?? metadata.assigned_to ?? null,
    lease_expires_at: nextMetadata.lease_expires_at ?? null,
  };
  });
}
