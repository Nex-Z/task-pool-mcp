import { z } from "zod";
import { assertLeader, resolveActor } from "../config.js";
import { listIssues } from "../github.js";
import {
  DEFAULT_LEASE_MINUTES,
  isTaskLeaseExpired,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  type TaskStatus,
} from "../models.js";
import { reclaimTask } from "./reclaimTask.js";

const RECLAIMABLE_STATUSES = ["assigned", "in-progress", "in-review"] as const;

export const sweepStaleTasksSchema = z.object({
  project: z.string().min(1).optional(),
  actor: z.string().min(1).optional(),
  reason: z.string().optional().default("lease expired sweep"),
  dry_run: z.boolean().optional().default(false),
  limit: z.number().int().positive().max(100).optional().default(50),
  statuses: z
    .array(z.enum(RECLAIMABLE_STATUSES))
    .optional()
    .default([...RECLAIMABLE_STATUSES]),
});

export type SweepStaleTasksInput = z.infer<typeof sweepStaleTasksSchema>;

export async function sweepStaleTasks(input: SweepStaleTasksInput) {
  const { project, actor, reason, dry_run, limit, statuses } = input;
  const resolvedActor = resolveActor(actor);

  assertLeader(resolvedActor, "sweep_stale_tasks", project);

  const issues = await listIssues({ state: "open", project });
  const stale = issues
    .map((issue) => {
      const labels = Array.isArray(issue.labels)
        ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
        : [];
      const statusLabel = labels.find((name) => name in LABEL_TO_STATUS);
      const status = statusLabel ? LABEL_TO_STATUS[statusLabel] : ("pending" as TaskStatus);
      const metadata = parseTaskMetadata(issue.body ?? "");
      return {
        issue_number: issue.number,
        title: issue.title,
        status,
        assignee: issue.assignee?.login ?? null,
        assigned_to: metadata.assigned_to ?? null,
        required_roles: metadata.required_roles ?? [],
        claimed_by: metadata.claimed_by ?? null,
        heartbeat_at: metadata.heartbeat_at ?? null,
        lease_expires_at: metadata.lease_expires_at ?? null,
        lease_expired: isTaskLeaseExpired(metadata),
      };
    })
    .filter((task) => statuses.includes(task.status as (typeof RECLAIMABLE_STATUSES)[number]))
    .filter((task) => task.lease_expired)
    .slice(0, limit);

  if (dry_run) {
    return { dry_run: true as const, stale };
  }

  const reclaimed = [];
  for (const task of stale) {
    const result = await reclaimTask({
      issue_number: task.issue_number,
      project,
      actor: resolvedActor,
      reason,
      force: false,
      lease_minutes: DEFAULT_LEASE_MINUTES,
    });
    reclaimed.push({ issue_number: task.issue_number, result });
  }

  return {
    dry_run: false as const,
    scanned: issues.length,
    reclaimed,
  };
}
