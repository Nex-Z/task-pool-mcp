import { Octokit } from "@octokit/rest";
import { getProjectConfig } from "./config.js";
import { LABEL_TO_STATUS, TaskStatus } from "./models.js";

const octokitCache = new Map<string, Octokit>();

export interface GithubContext {
  project: string;
  owner: string;
  repo: string;
  octokit: Octokit;
}

export function getGithubContext(project?: string): GithubContext {
  const config = getProjectConfig(project);
  const [owner, repo] = config.repo.split("/");
  if (!owner || !repo) {
    throw new Error(`Invalid repo for project ${config.key}: "${config.repo}". Expected "owner/repo".`);
  }

  let octokit = octokitCache.get(config.token);
  if (!octokit) {
    octokit = new Octokit({ auth: config.token });
    octokitCache.set(config.token, octokit);
  }

  return { project: config.key, owner, repo, octokit };
}

export function getTaskStatusFromLabels(labels: { name?: string }[]): TaskStatus {
  for (const label of labels) {
    const name = label.name ?? "";
    if (name in LABEL_TO_STATUS) {
      return LABEL_TO_STATUS[name];
    }
  }
  return "pending";
}

export async function fetchIssue(issue_number: number, project?: string) {
  const { octokit, owner, repo } = getGithubContext(project);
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
  project?: string;
}) {
  const { octokit, owner, repo } = getGithubContext(params?.project);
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
  labels: string[],
  project?: string
) {
  const { octokit, owner, repo } = getGithubContext(project);
  const { data } = await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    labels,
  });
  return data;
}

export async function closeIssue(issue_number: number, project?: string) {
  const { octokit, owner, repo } = getGithubContext(project);
  const { data } = await octokit.rest.issues.update({
    owner,
    repo,
    issue_number,
    state: "closed",
  });
  return data;
}

export async function addComment(
  issue_number: number,
  body: string,
  project?: string
) {
  const { octokit, owner, repo } = getGithubContext(project);
  const { data } = await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number,
    body,
  });
  return data;
}
