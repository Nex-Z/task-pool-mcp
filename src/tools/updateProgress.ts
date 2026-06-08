import { randomUUID } from "node:crypto";
import { z } from "zod";
import { resolveActor } from "../config.js";
import { fetchIssue, addComment, getGithubContext } from "../github.js";
import { withIssueLock } from "../locks.js";
import {
  DEFAULT_LEASE_MINUTES,
  injectTaskMetadata,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  STATUS_LABELS,
  type TaskStatus,
  withTaskLease,
} from "../models.js";

export const updateProgressSchema = z.object({
  project: z.string().min(1).optional(),
  issue_number: z.number().int().positive(),
  message: z.string().min(1),
  set_status: z.enum(["in-progress", "in-review"]).nullable().optional(),
  actor: z.string().min(1).optional(),
  lease_minutes: z.number().int().positive().optional().default(DEFAULT_LEASE_MINUTES),
});

export type UpdateProgressInput = z.infer<typeof updateProgressSchema>;

const ALLOWED_STATUS_TRANSITIONS: Partial<Record<TaskStatus, TaskStatus[]>> = {
  assigned: ["in-progress"],
  "in-progress": ["in-progress", "in-review"],
  "in-review": ["in-progress", "in-review"],
};

export async function updateProgress(input: UpdateProgressInput) {
  const { project, issue_number, message, set_status, actor, lease_minutes } = input;
  const resolvedActor = resolveActor(actor);
  const { octokit, owner, repo } = getGithubContext(project);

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

  const metadata = parseTaskMetadata(issue.body ?? "");
  const leaseOwner = metadata.claimed_by ?? metadata.assigned_to ?? null;
  if (!resolvedActor && leaseOwner) {
    return { error: "missing_actor" as const };
  }
  if (resolvedActor && leaseOwner && resolvedActor !== leaseOwner) {
    return { error: "not_assignee" as const, assigned_to: leaseOwner };
  }

  if (
    set_status &&
    currentStatus !== set_status &&
    !ALLOWED_STATUS_TRANSITIONS[currentStatus]?.includes(set_status)
  ) {
    return {
      error: "invalid_status_transition" as const,
      current_status: currentStatus,
      requested_status: set_status,
    };
  }

  const statusLabels = Object.values(STATUS_LABELS);
  const nextStatus = set_status ?? currentStatus;
  const nextLabels = set_status
    ? labels
        .filter((l) => !statusLabels.includes(l))
        .concat(STATUS_LABELS[set_status])
    : labels;

  const shouldRefreshLease = ["assigned", "in-progress", "in-review"].includes(nextStatus);
  const nextLeaseOwner = leaseOwner ?? resolvedActor;
  const nextMetadata =
    shouldRefreshLease && nextLeaseOwner
      ? withTaskLease(
          { ...metadata, assigned_to: metadata.assigned_to ?? nextLeaseOwner },
          nextLeaseOwner,
          metadata.claim_id ?? randomUUID(),
          new Date(),
          lease_minutes
        )
      : metadata;

  if (set_status || nextMetadata !== metadata) {
    await octokit.rest.issues.update({
      owner,
      repo,
      issue_number,
      labels: nextLabels,
      body: injectTaskMetadata(issue.body ?? "", nextMetadata),
    });
  }

  const timestamp = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
  const commentBody = `[${timestamp}] ${message}`;
  const comment = await addComment(issue_number, commentBody, project);

  return {
    comment_url: comment.html_url,
    status: nextStatus,
    lease_expires_at: nextMetadata.lease_expires_at ?? null,
  };
  });
}
