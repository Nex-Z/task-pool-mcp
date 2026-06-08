import { z } from "zod";
import {
  listIssues,
  fetchIssue,
  closeIssue,
  addComment,
  updateIssueLabels,
} from "../github.js";
import { parseDependsOn, STATUS_LABELS } from "../models.js";

export const completeTaskSchema = z.object({
  issue_number: z.number().int().positive(),
  summary: z.string().min(1),
});

export type CompleteTaskInput = z.infer<typeof completeTaskSchema>;

export async function completeTask(input: CompleteTaskInput) {
  const { issue_number, summary } = input;

  // 1. Update label to done and close issue
  const issue = await fetchIssue(issue_number);

  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
    : [];

  const statusLabels = Object.values(STATUS_LABELS);
  const newLabels = labels
    .filter((l) => !statusLabels.includes(l))
    .concat(STATUS_LABELS.done);

  await updateIssueLabels(issue_number, newLabels);
  await closeIssue(issue_number);
  await addComment(
    issue_number,
    `✅ 任务完成\n\n**Summary:**\n${summary}`
  );

  // 2. Scan downstream blocked issues and unlock if all deps are closed
  const blockedIssues = await listIssues({
    state: "open",
    labels: STATUS_LABELS.blocked,
  });

  const unlocked: number[] = [];

  for (const bi of blockedIssues) {
    const deps = parseDependsOn(bi.body ?? "");
    let allClosed = true;
    for (const dep of deps) {
      try {
        const depIssue = await fetchIssue(dep);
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
      const biLabels = Array.isArray(bi.labels)
        ? bi.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
        : [];
      const unlockedStatus = bi.assignee ? STATUS_LABELS.assigned : STATUS_LABELS.available;
      const newBiLabels = biLabels
        .filter((l) => !statusLabels.includes(l))
        .concat(unlockedStatus);
      await updateIssueLabels(bi.number, newBiLabels);
      await addComment(
        bi.number,
        `🔓 前置任务已完成，此任务已解锁，可以认领。`
      );
      unlocked.push(bi.number);
    }
  }

  return { unlocked };
}
