import { z } from "zod";
import { fetchIssue, addComment, updateIssueLabels, owner, repo, octokit } from "../github.js";
import { STATUS_LABELS } from "../models.js";

export const updateProgressSchema = z.object({
  issue_number: z.number().int().positive(),
  message: z.string().min(1),
  set_status: z.enum(["in-progress", "in-review"]).nullable().optional(),
});

export type UpdateProgressInput = z.infer<typeof updateProgressSchema>;

export async function updateProgress(input: UpdateProgressInput) {
  const { issue_number, message, set_status } = input;

  if (set_status) {
    const issue = await fetchIssue(issue_number);
    const labels = Array.isArray(issue.labels)
      ? issue.labels.map((l) => (typeof l === "string" ? l : l.name ?? ""))
      : [];

    const statusLabels = Object.values(STATUS_LABELS);
    const newLabels = labels
      .filter((l) => !statusLabels.includes(l))
      .concat(STATUS_LABELS[set_status]);

    await octokit.rest.issues.update({
      owner,
      repo,
      issue_number,
      labels: newLabels,
    });
  }

  const timestamp = new Date().toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" });
  const commentBody = `[${timestamp}] ${message}`;
  const comment = await addComment(issue_number, commentBody);

  return { comment_url: comment.html_url };
}
