import { randomUUID } from "node:crypto";
import { z } from "zod";
import { getActorProfile, getActorRoles, resolveActor } from "../config.js";
import { fetchIssue, addComment, getGithubContext } from "../github.js";
import { withIssueLock } from "../locks.js";
import {
  DEFAULT_LEASE_MINUTES,
  injectTaskMetadata,
  parseTaskMetadata,
  STATUS_LABELS,
  withTaskLease,
} from "../models.js";

export const claimTaskSchema = z.object({
  project: z.string().min(1).optional(),
  issue_number: z.number().int().positive(),
  actor: z.string().min(1).optional(),
  roles: z.array(z.string().min(1)).optional().default([]),
  github_assignee: z.string().min(1).nullable().optional(),
  assignee: z.string().min(1).optional(),
  lease_minutes: z.number().int().positive().optional().default(DEFAULT_LEASE_MINUTES),
});

export type ClaimTaskInput = z.infer<typeof claimTaskSchema>;

export async function claimTask(input: ClaimTaskInput) {
  const { project, issue_number, actor, assignee, roles, github_assignee, lease_minutes } = input;
  const resolvedActor = resolveActor(actor ?? assignee);
  if (!resolvedActor) return { error: "missing_actor" as const };

  const actorRoles = getActorRoles(resolvedActor, roles);
  const githubAssignee = github_assignee ?? getActorProfile(resolvedActor)?.githubAssignee;
  const { octokit, owner, repo } = getGithubContext(project);

  return withIssueLock(project, issue_number, resolvedActor, async () => {
    const issue = await fetchIssue(issue_number, project);
    const labels = Array.isArray(issue.labels)
      ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
      : [];

    if (issue.state === "closed" || labels.includes(STATUS_LABELS.done)) {
      return { error: "task_done" as const };
    }

    if (!labels.includes(STATUS_LABELS.available)) {
      return { error: "already_claimed" as const };
    }

    const currentMetadata = parseTaskMetadata(issue.body ?? "");
    if (currentMetadata.assigned_to && currentMetadata.assigned_to !== resolvedActor) {
      return {
        error: "not_assigned_to_actor" as const,
        assigned_to: currentMetadata.assigned_to,
      };
    }

    const requiredRoles = currentMetadata.required_roles ?? [];
    if (
      requiredRoles.length > 0 &&
      !requiredRoles.some((role) => actorRoles.includes(role))
    ) {
      return {
        error: "missing_required_role" as const,
        required_roles: requiredRoles,
        actor_roles: actorRoles,
      };
    }

    const statusLabels = Object.values(STATUS_LABELS);
    const newLabels = labels
      .filter((l) => !statusLabels.includes(l))
      .concat(STATUS_LABELS.assigned);
    const claimId = randomUUID();
    const metadata = withTaskLease(
      { ...currentMetadata, assigned_to: currentMetadata.assigned_to ?? resolvedActor },
      resolvedActor,
      claimId,
      new Date(),
      lease_minutes
    );

    await octokit.rest.issues.update({
      owner,
      repo,
      issue_number,
      labels: newLabels,
      assignee: githubAssignee ?? undefined,
      body: injectTaskMetadata(issue.body ?? "", metadata),
    });

    const verified = await fetchIssue(issue_number, project);
    const verifiedLabels = Array.isArray(verified.labels)
      ? verified.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
      : [];
    const verifiedMetadata = parseTaskMetadata(verified.body ?? "");
    if (
      !verifiedLabels.includes(STATUS_LABELS.assigned) ||
      verifiedMetadata.claim_id !== claimId ||
      verifiedMetadata.claimed_by !== resolvedActor
    ) {
      return { error: "claim_conflict" as const };
    }

    await addComment(issue_number, `🤖 ${resolvedActor} 已认领此任务`, project);

    return {
      success: true as const,
      actor: resolvedActor,
      roles: actorRoles,
      claim_id: claimId,
      lease_expires_at: metadata.lease_expires_at ?? null,
    };
  });
}
