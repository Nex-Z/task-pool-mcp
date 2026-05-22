import { z } from "zod";
import { fetchIssue, updateIssueLabels, addComment, owner, repo, octokit } from "../github.js";
import { STATUS_LABELS } from "../models.js";

export const claimTaskSchema = z.object({
  issue_number: z.number().int().positive(),
  assignee: z.string().min(1),
});

export type ClaimTaskInput = z.infer<typeof claimTaskSchema>;

export async function claimTask(input: ClaimTaskInput) {
  const { issue_number, assignee } = input;

  const issue = await fetchIssue(issue_number);
  const labels = Array.isArray(issue.labels)
    ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
    : [];

  if (!labels.includes(STATUS_LABELS.available)) {
    return { error: "already_claimed" as const };
  }

  // Update assignee and labels
  const newLabels = labels
    .filter((l) => l !== STATUS_LABELS.available)
    .concat(STATUS_LABELS.assigned);

  await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    labels: newLabels,
    assignee,
  });

  await addComment(issue_number, `🤖 ${assignee} 已认领此任务`);

  return { success: true as const };
}
