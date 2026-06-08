import { Octokit } from "@octokit/rest";
import { LABEL_TO_STATUS, TaskStatus } from "./models.js";

const token = process.env.GITHUB_TOKEN;
const repoStr = process.env.GITHUB_REPO;

if (!token || !repoStr) {
  throw new Error(
    "Missing GITHUB_TOKEN or GITHUB_REPO environment variable."
  );
}

const [owner, repo] = repoStr.split("/");
if (!owner || !repo) {
  throw new Error(
    `Invalid GITHUB_REPO format: "${repoStr}". Expected "owner/repo-name".`
  );
}

export const octokit: Octokit = new Octokit({ auth: token });

export { owner, repo };

export function getTaskStatusFromLabels(labels: { name?: string }[]): TaskStatus {
  for (const label of labels) {
    const name = label.name ?? "";
    if (name in LABEL_TO_STATUS) {
      return LABEL_TO_STATUS[name];
    }
  }
  return "pending";
}

export async function fetchIssue(issue_number: number) {
  const { data } = await octokit.rest.issues.get({
    owner,
    repo,
    issue_number,
  });
  return data;
}

export async function listIssues(params?: {
  state?: "open" | "closed" | "all";
  labels?: string;
  assignee?: string;
}) {
  const issues = await octokit.paginate(octokit.rest.issues.listForRepo, {
    owner,
    repo,
    state: params?.state ?? "open",
    labels: params?.labels,
    assignee: params?.assignee,
    per_page: 100,
  });
  return issues.filter((issue) => !issue.pull_request);
}

export async function updateIssueLabels(
  issue_number: number,
  labels: string[]
) {
  const { data } = await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    labels,
  });
  return data;
}

export async function closeIssue(issue_number: number) {
  const { data } = await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    state: "closed",
  });
  return data;
}

export async function addComment(issue_number: number, body: string) {
  const { data } = await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number,
    body,
  });
  return data;
}
