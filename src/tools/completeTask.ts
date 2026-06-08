import { randomUUID } from "node:crypto";
import { z } from "zod";
import { assertLeader, resolveActor } from "../config.js";
import {
  listIssues,
  fetchIssue,
  closeIssue,
  addComment,
  getGithubContext,
} from "../github.js";
import { withIssueLock } from "../locks.js";
import {
  clearTaskLease,
  injectTaskMetadata,
  LABEL_TO_STATUS,
  parseTaskMetadata,
  STATUS_LABELS,
  withTaskLease,
} from "../models.js";

export const completeTaskSchema = z.object({
  project: z.string().min(1).optional(),
  issue_number: z.number().int().positive(),
  summary: z.string().min(1),
  actor: z.string().min(1).optional(),
});

export type CompleteTaskInput = z.infer<typeof completeTaskSchema>;

export async function completeTask(input: CompleteTaskInput) {
  const { project, issue_number, summary, actor } = input;
  const resolvedActor = resolveActor(actor);
  const { octokit, owner, repo } = getGithubContext(project);

  assertLeader(resolvedActor, "complete_task", project);

  return withIssueLock(project, issue_number, resolvedActor, async () => {
  // 1. Update label to done and close issue
  const issue = await fetchIssue(issue_number, project);

  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
    : [];

  const statusLabels = Object.values(STATUS_LABELS);
  const statusLabel = labels.find((name) => name in LABEL_TO_STATUS);
  const currentStatus = statusLabel
    ? LABEL_TO_STATUS[statusLabel]
    : "pending";
  if (issue.state === "closed" && currentStatus === "done") {
    return { unlocked: [], already_done: true as const };
  }

  if (currentStatus !== "in-review" && currentStatus !== "done") {
    return {
      error: "invalid_status_transition" as const,
      current_status: currentStatus,
      requested_status: "done" as const,
    };
  }

  const metadata = clearTaskLease(parseTaskMetadata(issue.body ?? ""));
  const newLabels = labels
    .filter((l) => !statusLabels.includes(l))
    .concat(STATUS_LABELS.done);

  await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    labels: newLabels,
    body: injectTaskMetadata(issue.body ?? "", metadata),
  });
  await closeIssue(issue_number, project);
  if (currentStatus !== "done") {
    await addComment(
      issue_number,
      `✅ 任务完成\n\n**Summary:**\n${summary}`,
      project
    );
  }

  // 2. Scan downstream blocked issues and unlock if all deps are closed
  const blockedIssues = await listIssues({
    state: "open",
    labels: STATUS_LABELS.blocked,
    project,
  });

  const unlocked: number[] = [];

  for (const bi of blockedIssues) {
    const blockedMetadata = parseTaskMetadata(bi.body ?? "");
    const deps = blockedMetadata.depends_on;
    let allClosed = true;
    for (const dep of deps) {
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
        allClosed = false;
        break;
      }
    }

    if (allClosed) {
      await withIssueLock(project, bi.number, resolvedActor, async () => {
        const latestBlockedIssue = await fetchIssue(bi.number, project);
        const biLabels = Array.isArray(latestBlockedIssue.labels)
          ? latestBlockedIssue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
          : [];
        if (!biLabels.includes(STATUS_LABELS.blocked)) return;

        const latestMetadata = parseTaskMetadata(latestBlockedIssue.body ?? "");
        const assignedTo = latestMetadata.assigned_to;
        const unlockedStatus = assignedTo ? STATUS_LABELS.assigned : STATUS_LABELS.available;
        const nextMetadata = assignedTo
          ? withTaskLease(latestMetadata, assignedTo, randomUUID())
          : clearTaskLease(latestMetadata);
        const newBiLabels = biLabels
          .filter((l) => !statusLabels.includes(l))
          .concat(unlockedStatus);
        await octokit.rest.issues.update({
          owner,
          repo,
          issue_number: bi.number,
          labels: newBiLabels,
          body: injectTaskMetadata(latestBlockedIssue.body ?? "", nextMetadata),
        });
        await addComment(
          bi.number,
          `🔓 前置任务已完成，此任务已解锁，可以认领。`,
          project
        );
        unlocked.push(bi.number);
      });
    }
  }

  return { unlocked };
  });
}
